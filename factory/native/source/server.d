/**
    `serve`: keeps one puppet loaded in the official runtime and answers
    JSON-lines requests on stdin, one JSON line per request on stdout.
    It is for interactive use (the viewer) and fast QA, where the one-shot
    commands would reload the puppet for every frame.

    Requests (`op` selects the operation):
        {"op":"load","file":"<file.inp2>"}
            -> parameters (name, isVec2, min, max, defaults), animations
               (count, timestep, length, lead-in/out), parts (draw-list order
               is reported per frame), texture slots.
        {"op":"set","values":[["<param>", x, y], ...]}
            Sets parameter values (they persist until set again).
        {"op":"animate","index":i,"frame":f}
            Pushes animation i's lanes at fractional frame f, exactly as
            AnimationPlayback.render does (see compiler.cmdAnimate).
        {"op":"update","dt":seconds,"drivers":true|false}
            One Puppet.update; drivers = physics on or off.
        {"op":"reset"}
            Puppet.resetDrivers: physics back to rest.
        {"op":"frame"}
            Puppet.draw (once per update), then the draw list: interleaved
            vertices [x, y, u, v, ...] in puppet space, indices, and commands
            (part, state, mask, blend, vertex/index offsets, element count,
            texture slots), plus every parameter value.
        {"op":"quit"}
    Errors answer {"ok":false,"error":"..."} and leave the session usable.
*/
module server;

import std.stdio;
import std.format;
import std.array;
import std.string : strip;

import inp.format;
import inp.format.json.reader : readJson;
import nulib.io.stream.memstream;

import inochi2d;
import inochi2d.core;
import inochi2d.nodes;
import inochi2d.param;
import inochi2d.puppet;
import inochi2d.animation;

import compiler : loadPuppet, numemCopy, findParam, collectParts, num, inum, req, has;
import oracle : jsonString;

private:

immutable string[] STATES = ["normal", "defineMask", "maskedDraw", "compositeBegin", "compositeEnd", "compositeBlit"];
immutable string[] MASKS = ["none", "mask", "dodge"];

DataNode parseLine(const(char)[] line) {
    ubyte[] data = numemCopy(cast(const(ubyte)[]) line);
    auto ms = new MemoryStream(data);
    auto res = readJson(ms);
    if (!res)
        throw new Exception("request is not valid JSON: " ~ res.error.idup);
    return res.get();
}

void describeLoad(ref Appender!string o, Puppet puppet, Part[] parts) {
    o ~= `"parameters":[`;
    foreach (i, p; puppet.parameters) {
        if (i) o ~= ",";
        o ~= `{"name":`;
        jsonString(o, p.name[]);
        o ~= format(`,"isVec2":%s,"min":[%.9g,%.9g],"max":[%.9g,%.9g],"defaults":[%.9g,%.9g]}`,
            p.isVec2 ? "true" : "false", p.min.x, p.min.y, p.max.x, p.max.y, p.defaults.x, p.defaults.y);
    }
    o ~= `],"animations":[`;
    foreach (i, ref an; puppet.animations) {
        if (i) o ~= ",";
        o ~= format(`{"timestep":%.9g,"length":%d,"leadIn":%d,"leadOut":%d}`, an.timestep, an.length, an.leadIn, an.leadOut);
    }
    o ~= `],"parts":[`;
    foreach (i, part; parts) {
        if (i) o ~= ",";
        jsonString(o, part.name[]);
    }
    o ~= format(`],"textures":%d`, puppet.textureCache.cache.length);
}

void describeFrame(ref Appender!string o, Puppet puppet, Part[] parts) {
    DrawList dl = puppet.drawList;
    auto allocs = dl.allocations;
    if (allocs.length != parts.length)
        throw new Exception(format("%d draw list allocations for %d parts", allocs.length, parts.length));
    o ~= `"params":{`;
    foreach (i, p; puppet.parameters) {
        if (i) o ~= ",";
        jsonString(o, p.name[]);
        o ~= format(`:[%.7g,%.7g]`, p.value.x, p.value.y);
    }
    o ~= `},"vertices":[`;
    foreach (i, ref v; dl.vertices) {
        if (i) o ~= ",";
        o ~= format(`%.7g,%.7g,%.7g,%.7g`, v.vtx.x, v.vtx.y, v.uv.x, v.uv.y);
    }
    o ~= `],"indices":[`;
    foreach (i, idx; dl.indices) {
        if (i) o ~= ",";
        o ~= format("%d", idx);
    }
    o ~= `],"commands":[`;
    foreach (ci, ref cmd; dl.commands) {
        if (ci) o ~= ",";
        o ~= `{"part":`;
        uint vtxCount = 0;
        foreach (i, ref al; allocs)
            if (cmd.elemCount && al.idxOffset == cmd.idxOffset && al.vtxOffset == cmd.vtxOffset) {
                jsonString(o, parts[i].name[]);
                vtxCount = al.vtxCount;
                break;
            }
        if (!vtxCount) o ~= "null";
        o ~= format(`,"vtxCount":%d`, vtxCount);
        // Part draws carry PartVars (tint, screen tint, opacity, emission);
        // mask definitions do not use them.
        if (cmd.state == DrawState.normal || cmd.state == DrawState.maskedDraw) {
            auto pv = cast(PartVars*) cmd.variables.ptr;
            o ~= format(`,"opacity":%.7g,"tint":[%.7g,%.7g,%.7g],"screenTint":[%.7g,%.7g,%.7g]`,
                pv.opacity, pv.tint.x, pv.tint.y, pv.tint.z, pv.screenTint.x, pv.screenTint.y, pv.screenTint.z);
        }
        o ~= format(`,"state":"%s","mask":"%s","blend":%d,"vtxOffset":%d,"idxOffset":%d,"elements":%d,"textures":[`,
            cmd.state < STATES.length ? STATES[cmd.state] : "unknown",
            cmd.maskMode < MASKS.length ? MASKS[cmd.maskMode] : "unknown",
            cast(uint) cmd.blendMode, cmd.vtxOffset, cmd.idxOffset, cmd.elemCount);
        bool first = true;
        foreach (tex; cmd.sources) {
            if (!tex) continue;
            if (!first) o ~= ",";
            first = false;
            o ~= format("%d", puppet.getTextureSlotIndexFor(tex));
        }
        o ~= "]}";
    }
    o ~= "]";
}

public int cmdServe() {
    Puppet puppet;
    Part[] parts;
    bool drawn = false;
    foreach (line; stdin.byLine) {
        auto text = line.strip;
        if (!text.length) continue;
        Appender!string o;
        bool quit = false;
        try {
            DataNode r = parseLine(text);
            string op = req(r, "op", "request").text.idup;
            if (op != "load" && op != "quit" && !puppet)
                throw new Exception("no puppet loaded");
            o ~= `{"ok":true`;
            switch (op) {
                case "load":
                    string error;
                    Puppet loaded = loadPuppet(req(r, "file", "load").text.idup, error);
                    if (!loaded) throw new Exception("load failed: " ~ error);
                    puppet = loaded;
                    parts = null;
                    collectParts(puppet.root, parts);
                    drawn = false;
                    o ~= ",";
                    describeLoad(o, puppet, parts);
                    break;
                case "set":
                    foreach (ref v; req(r, "values", "set").array) {
                        if (!v.isArray || v.length < 2)
                            throw new Exception(`set: each value is ["name", x] or ["name", x, y]`);
                        Parameter p = findParam(puppet, v[0].text.idup);
                        p.value = vec2(num(v[1]), v.length > 2 ? num(v[2]) : p.value.y);
                    }
                    break;
                case "animate":
                    int index = inum(req(r, "index", "animate"));
                    if (index < 0 || index >= puppet.animations.length)
                        throw new Exception(format("no animation %d", index));
                    float frame = num(req(r, "frame", "animate"));
                    foreach (ref lane; puppet.animations[index].lanes) {
                        if (!lane.paramRef || !lane.paramRef.targetParam)
                            throw new Exception("animation lane has no parameter after load");
                        lane.paramRef.targetParam.pushIOffsetAxis(lane.paramRef.targetAxis, lane.get(frame), lane.mergeMode);
                    }
                    break;
                case "update":
                    puppet.enableDrivers = has(r, "drivers") ? r["drivers"].tryCoerce!bool(true) : true;
                    puppet.update(num(req(r, "dt", "update")));
                    drawn = false;
                    break;
                case "reset":
                    version (IN_LEGACY) puppet.resetDrivers();
                    break;
                case "frame":
                    if (!drawn) {
                        puppet.draw(0);
                        drawn = true;
                    }
                    o ~= ",";
                    describeFrame(o, puppet, parts);
                    break;
                case "quit":
                    quit = true;
                    break;
                default:
                    throw new Exception("unknown op " ~ op);
            }
            o ~= "}";
        } catch (Exception e) {
            o = Appender!string();
            o ~= `{"ok":false,"error":`;
            jsonString(o, e.msg);
            o ~= "}";
        }
        writeln(o[]);
        stdout.flush();
        if (quit) break;
    }
    return 0;
}
