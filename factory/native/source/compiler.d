/**
    Headless puppet compiler on the official Inochi2D SDK.

    `build <plan.json> <out.inp2>`
        Constructs a Puppet with the official object model (Puppet, Node,
        Part, MeshData, Texture, Parameter1D), serializes the payload with the
        official `Puppet.serialize` (every node/mesh/parameter field comes from
        the SDK's own onSerialize code) and writes the stream with the official
        `writeINP` (INP2). The only hand-built section is TEX_SECT, because the
        SDK at the pinned commit has no texture serializer (Puppet.toStream is a
        stub). It is built to match `Puppet.loadTextures`, the official loader.

    `inspect <file.inp2>`
        Loads the file with the official `Puppet.fromStream`, runs one
        `update`, and prints a JSON summary of what the runtime constructed,
        plus the canonical dump of the payload the SDK re-serializes.

    The plan format is factory/schemas/puppet-plan/0.1.0.schema.json. It is
    read with the official inp JSON reader.
*/
module compiler;

import std.stdio;
import std.file;
import std.format;
import std.array;

import inp.format;
import inp.format.json.reader : readJson;
import nulib.io.stream.memstream;
import numem.core.memory : nu_malloca;
import numem;
import nulib.string : nstring;

import inochi2d;
import inochi2d.core;
import inochi2d.nodes;
import inochi2d.param;
import inochi2d.puppet;

import oracle : dump, jsonString;

private:

__gshared string[] sinkMessages;

extern (C) void sinkError(const(char)* msg, const(char)* file, uint line) @nogc nothrow {
    (cast(void function(string, const(char)*) @nogc nothrow)&recordSinkNoThrow)("error", msg);
}

extern (C) void sinkWarning(const(char)* msg, const(char)* file, uint line) @nogc nothrow {
    (cast(void function(string, const(char)*) @nogc nothrow)&recordSinkNoThrow)("warning", msg);
}

extern (C) void sinkInfo(const(char)* msg, const(char)* file, uint line) @nogc nothrow {
}

void recordSink(string level, const(char)* msg) {
    import core.stdc.string : strlen;
    sinkMessages ~= level ~ ": " ~ msg[0 .. strlen(msg)].idup;
}

void recordSinkNoThrow(string level, const(char)* msg) nothrow {
    try { recordSink(level, msg); } catch (Exception) {}
}

ubyte[] numemCopy(const(ubyte)[] raw) {
    ubyte[] data = nu_malloca!ubyte(raw.length);
    data[] = raw[];
    return data;
}

DataNode readJsonFile(string path) {
    ubyte[] raw = cast(ubyte[]) std.file.read(path);
    ubyte[] data = numemCopy(raw);
    auto ms = new MemoryStream(data);
    auto res = readJson(ms, raw.length);
    if (!res)
        throw new Exception("plan is not valid JSON: " ~ res.error.idup);
    return res.get();
}

float num(ref DataNode n) {
    return n.tryCoerce!float(float.nan);
}

int inum(ref DataNode n) {
    return cast(int) n.tryCoerce!long(0);
}

ref DataNode req(ref DataNode obj, string key, string where) {
    auto p = key in obj;
    if (!p)
        throw new Exception(where ~ ": missing \"" ~ key ~ "\"");
    return *p;
}

string dirOf(string path) {
    foreach_reverse (i, c; path)
        if (c == '/')
            return path[0 .. i];
    return ".";
}

vec2[] readVec2s(ref DataNode arr, string where) {
    if (!arr.isArray || arr.length % 2 != 0)
        throw new Exception(where ~ ": expected a flat array of x,y pairs");
    vec2[] result;
    for (size_t i = 0; i < arr.length; i += 2)
        result ~= vec2(num(arr[i]), num(arr[i + 1]));
    return result;
}

uint[] readIndices(ref DataNode arr, string where) {
    if (!arr.isArray || arr.length % 3 != 0)
        throw new Exception(where ~ ": expected a flat array of triangle indices");
    uint[] result;
    foreach (ref v; arr.array)
        result ~= cast(uint) v.tryCoerce!long(0);
    return result;
}

public int cmdBuild(string planPath, string outPath) {
    DataNode plan = readJsonFile(planPath);
    if (req(plan, "planVersion", "plan").text != "0.1.0")
        throw new Exception("unsupported planVersion " ~ plan["planVersion"].text.idup ~ " (supported: 0.1.0)");
    string baseDir = dirOf(planPath);

    Puppet puppet = nogc_new!Puppet();
    puppet.properties.name = nstring(req(req(plan, "puppet", "plan"), "name", "puppet").text);

    // Textures: decode with the official TextureData loader (proves the
    // runtime can decode them) and keep the original encoded bytes for TEX_SECT.
    Texture[] textures;
    ubyte[][] encoded;
    foreach (i, ref t; req(plan, "textures", "plan").array) {
        string where = format("textures[%d]", i);
        if (req(t, "encoding", where).text != "png")
            throw new Exception(where ~ ": only png is supported");
        string p = req(t, "path", where).text.idup;
        ubyte[] bytes = cast(ubyte[]) std.file.read(p.length && p[0] == '/' ? p : baseDir ~ "/" ~ p);
        Texture tex = Texture.createForData(TextureData.load(numemCopy(bytes)));
        uint slot = puppet.textureCache.add(tex);
        if (slot != i)
            throw new Exception(where ~ format(": texture cache assigned slot %d", slot));
        textures ~= tex;
        encoded ~= bytes;
    }

    // Nodes, in plan order. A node's parent must come before it.
    Node[] nodes;
    foreach (i, ref n; req(plan, "nodes", "plan").array) {
        string where = format("nodes[%d]", i);
        Node parent = puppet.root;
        if (auto pp = "parent" in n) {
            if (!(*pp).isType(DataNodeType.undefined)) {
                int pi = inum(*pp);
                if (pi < 0 || pi >= nodes.length)
                    throw new Exception(where ~ ": parent must reference an earlier node");
                parent = nodes[pi];
            }
        }

        Node node;
        string type = req(n, "type", where).text.idup;
        switch (type) {
            case "Node":
                node = nogc_new!Node(parent);
                break;
            case "Part":
                ref DataNode m = req(n, "mesh", where);
                MeshData md = MeshData(readVec2s(req(m, "vertices", where ~ ".mesh"), where ~ ".mesh.vertices"),
                    readVec2s(req(m, "uvs", where ~ ".mesh"), where ~ ".mesh.uvs"),
                    readIndices(req(m, "indices", where ~ ".mesh"), where ~ ".mesh.indices"));
                if (md.vertices.length != md.uvs.length)
                    throw new Exception(where ~ ": vertices and uvs differ in length");
                foreach (idx; md.indices)
                    if (idx >= md.vertices.length)
                        throw new Exception(where ~ format(": index %d out of range", idx));
                Texture[] partTex;
                foreach (ref ti; req(n, "textures", where).array) {
                    int tIndex = inum(ti);
                    if (tIndex < 0 || tIndex >= textures.length)
                        throw new Exception(where ~ ": texture index out of range");
                    partTex ~= textures[tIndex];
                }
                Part part = nogc_new!Part(md, partTex, parent);
                if (auto z = "zsort" in n)
                    part.zSort = inum(*z);
                node = part;
                break;
            default:
                throw new Exception(where ~ ": unsupported node type " ~ type);
        }
        node.name = nstring(req(n, "name", where).text);
        if (auto t = "translation" in n) {
            node.localTransform.translation = vec3(num((*t)[0]), num((*t)[1]), 0);
        }
        nodes ~= node;
    }

    // Parameters.
    if (auto params = "parameters" in plan) {
        foreach (i, ref p; (*params).array) {
            string where = format("parameters[%d]", i);
            if (req(p, "type", where).text != "1D")
                throw new Exception(where ~ ": only 1D parameters are supported");
            auto param = nogc_new!Parameter1D(req(p, "name", where).text.idup);
            param.min = num(req(p, "min", where));
            param.max = num(req(p, "max", where));
            param.defaults = num(req(p, "default", where));
            puppet.addParameter(param);
        }
    }

    // Payload via the official serializer.
    DataNode root = DataNode.createObject();
    puppet.serialize(root);

    // TEX_SECT, matching Puppet.loadTextures: [{encoding: ubyte, data: blob}].
    DataNode texSect = DataNode.createArray();
    foreach (bytes; encoded) {
        DataNode entry = DataNode.createObject();
        entry["encoding"] = DataNode(cast(ubyte) INP_TEX_FMT_PNG);
        entry["data"] = DataNode(bytes);
        texSect ~= entry;
    }
    root[INP_TAG_TEXTURES] = texSect;

    // Official INP2 writer.
    auto ms = new MemoryStream(1024);
    writeINP(ms, root, INPFileFormat.inp2);
    size_t len = cast(size_t) ms.tell();
    ubyte[] buf = new ubyte[len];
    ms.seek(0);
    ms.read(buf);
    std.file.write(outPath, buf);
    return 0;
}

void describeNode(ref Appender!string o, Node node, uint depth) {
    o ~= `{"type":`;
    jsonString(o, node.typeId.sid);
    o ~= `,"name":`;
    jsonString(o, node.name[]);
    o ~= format(`,"depth":%d`, depth);
    auto t = node.localTransform.translation;
    o ~= format(`,"translation":[%.9g,%.9g]`, t.x, t.y);
    if (auto part = cast(Part) node) {
        MeshData md = MeshData(part.mesh);
        o ~= format(`,"zsort":%d,"mesh":{"vertices":%d,"triangles":%d}`, part.zSort, md.vertices.length, md.indices.length / 3);
        o ~= `,"textureSlots":[`;
        bool first = true;
        foreach (tex; part.textures) {
            if (!tex)
                continue;
            if (!first) o ~= ",";
            first = false;
            o ~= format("%d", node.puppet.getTextureSlotIndexFor(tex));
        }
        o ~= "]";
    }
    o ~= `,"children":[`;
    foreach (i, child; node.children) {
        if (i) o ~= ",";
        describeNode(o, child, depth + 1);
    }
    o ~= "]}";
}

public int cmdInspect(string path) {
    IOSink sink;
    sink.error = &sinkError;
    sink.warning = &sinkWarning;
    sink.info = &sinkInfo;

    ubyte[] raw = cast(ubyte[]) std.file.read(path);
    ubyte[] data = numemCopy(raw);
    auto ms = new MemoryStream(data);
    auto res = Puppet.fromStream(ms, sink);
    Appender!string o;
    if (!res) {
        o ~= `{"loaded":false,"error":`;
        jsonString(o, res.error);
        o ~= "}";
        writeln(o[]);
        return 2;
    }
    Puppet puppet = res.get();
    puppet.update(1.0f / 60.0f);

    o ~= `{"loaded":true,"name":`;
    jsonString(o, puppet.properties.name[]);
    o ~= `,"textures":[`;
    foreach (i, tex; puppet.textureCache.cache) {
        if (i) o ~= ",";
        if (!tex) { o ~= "null"; continue; }
        o ~= format(`{"width":%d,"height":%d,"channels":%d}`, tex.width, tex.height, tex.channels);
    }
    o ~= `],"root":`;
    describeNode(o, puppet.root, 0);
    o ~= `,"parameters":[`;
    foreach (i, p; puppet.parameters) {
        if (i) o ~= ",";
        o ~= `{"name":`;
        jsonString(o, p.name[]);
        if (auto p1 = cast(Parameter1D) p)
            o ~= format(`,"type":"1D","min":%.9g,"max":%.9g,"default":%.9g`, p1.min, p1.max, p1.defaults);
        o ~= "}";
    }
    o ~= `],"messages":[`;
    foreach (i, m; sinkMessages) {
        if (i) o ~= ",";
        jsonString(o, m);
    }
    o ~= `],"reserialized":`;
    DataNode again = DataNode.createObject();
    puppet.serialize(again);
    dump(o, again);
    o ~= "}";
    writeln(o[]);
    return 0;
}
