/**
    Headless puppet compiler on the official Inochi2D SDK.

    `build <plan.json> <out.inp2>`
        Constructs a Puppet with the official object model (Puppet, Node,
        Part, MeshData, Texture, Parameter, Value/DeformationParameterBinding),
        serializes the payload with the official `Puppet.serialize` (every
        node/mesh/parameter/binding field comes from the SDK's own onSerialize
        code) and writes the stream with the official `writeINP` (INP2). The
        only hand-built section is TEX_SECT, because `Puppet.toStream` is a stub
        at the pinned commit. It is built to match `Puppet.loadTextures`.

    `inspect <file.inp2>`
        Loads the file with the official `Puppet.fromStream`, runs one
        `update`, and prints a JSON summary of what the runtime constructed,
        plus the canonical dump of the payload the SDK re-serializes.

    `pose <file.inp2> [<param>=<x>[,<y>] ...]`
        Loads the file, sets parameter values, runs one `update` with physics
        drivers off, and prints each Part's deformed world-space vertices and
        transform offset.

    `simulate <file.inp2> <frames> <dt> [<param>=<x>[,<y>] ...]`
        Runs the puppet over time with physics on: one frame at rest, then the
        given values held as a step input. Prints parameter values and Part
        centroids per frame.

    `animate <file.inp2> <index> <frames> <dt> [loop]`
        Plays a stored animation with physics on (see cmdAnimate).

    `draw <file.inp2> [<param>=<x>[,<y>] ...]`
        Runs one update and the official Puppet.draw, and prints the DrawList
        commands in draw order (see cmdDraw).

    The plan format is factory/schemas/puppet-plan/0.5.0.schema.json. It is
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
import numem.core.memory : nu_malloca, nu_mallocT;
import numem;
import nulib.string : nstring;

import inochi2d;
import inochi2d.core;
import inochi2d.nodes;
import inochi2d.param;
import inochi2d.puppet;
import inochi2d.animation;

import oracle : dump, jsonString;

private:

public ubyte[] numemCopy(const(ubyte)[] raw) {
    ubyte[] data = nu_malloca!ubyte(raw.length);
    data[] = raw[];
    return data;
}

DataNode readJsonFile(string path) {
    ubyte[] raw = cast(ubyte[]) std.file.read(path);
    ubyte[] data = numemCopy(raw);
    auto ms = new MemoryStream(data);
    auto res = readJson(ms);
    if (!res)
        throw new Exception("plan is not valid JSON: " ~ res.error.idup);
    return res.get();
}

public float num(ref DataNode n) {
    return n.tryCoerce!float(float.nan);
}

public int inum(ref DataNode n) {
    return cast(int) n.tryCoerce!long(0);
}

public ref DataNode req(ref DataNode obj, string key, string where) {
    if (!obj.isObject || key !in obj)
        throw new Exception(where ~ ": missing \"" ~ key ~ "\"");
    return obj[key];
}

public bool has(ref DataNode obj, string key) {
    return obj.isObject && (key in obj) && !obj[key].isType(DataNodeType.undefined);
}

vec2 readVec2(ref DataNode arr, string where) {
    if (!arr.isArray || arr.length != 2)
        throw new Exception(where ~ ": expected [x, y]");
    return vec2(num(arr[0]), num(arr[1]));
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

struct MaskSpec {
    Part part;
    Visual source;
    MaskingMode mode;
    bool done;
}

/** Sets obj[key] = value on the serialized node whose "guid" is `guid`. */
bool setInTree(ref DataNode obj, string guid, string key, DataNode value) {
    if (has(obj, "guid") && obj["guid"].text == guid) {
        obj[key] = value;
        return true;
    }
    if (has(obj, "children"))
        foreach (ref child; obj["children"].array)
            if (setInTree(child, guid, key, value)) return true;
    return false;
}

Parameter buildParameter(ref DataNode p, Node[] nodes, string where) {
    ref DataNode iv = req(p, "isVec2", where);
    if (!iv.isType(DataNodeType.boolean_))
        throw new Exception(where ~ ".isVec2: expected a boolean");
    bool isVec2 = iv.tryCoerce!bool(false);
    auto param = nogc_new!Parameter(req(p, "name", where).text.idup, isVec2);
    param.min = readVec2(req(p, "min", where), where ~ ".min");
    param.max = readVec2(req(p, "max", where), where ~ ".max");
    param.defaults = readVec2(req(p, "defaults", where), where ~ ".defaults");
    param.value = param.defaults;

    // Axis points are normalized (0..1) breakpoints. Parameter.insertAxisPoint
    // at the pin overwrites instead of inserting, so the list is set directly,
    // before any binding exists (bindings size their keypoint grids from it).
    ref DataNode axes = req(p, "axisPoints", where);
    if (!axes.isArray || axes.length != 2)
        throw new Exception(where ~ ".axisPoints: expected two axes");
    foreach (a; 0 .. 2) {
        ref DataNode axis = axes[a];
        string aw = format("%s.axisPoints[%d]", where, a);
        if (!axis.isArray || axis.length < 2)
            throw new Exception(aw ~ ": need at least two points");
        if (!isVec2 && a == 1 && axis.length != 2)
            throw new Exception(aw ~ ": a 1D parameter keeps the Y axis at [0, 1]");
        param.axisPoints[a].resize(axis.length);
        foreach (k; 0 .. axis.length) {
            float v = num(axis[k]);
            if ((k == 0 && v != 0) || (k == axis.length - 1 && v != 1) || (k > 0 && v <= param.axisPoints[a][k - 1]))
                throw new Exception(aw ~ ": points must rise strictly from 0 to 1");
            param.axisPoints[a][k] = v;
        }
    }
    uint xCount = param.axisPointCount(0), yCount = param.axisPointCount(1);

    if (has(p, "bindings")) {
        foreach (bi, ref b; p["bindings"].array) {
            string bw = format("%s.bindings[%d]", where, bi);
            int ni = inum(req(b, "node", bw));
            if (ni < 0 || ni >= nodes.length)
                throw new Exception(bw ~ ": node index out of range");
            Node target = nodes[ni];
            string prop = req(b, "property", bw).text.idup;
            bool isDeform = prop == "deform";
            if (isDeform) {
                if (!cast(Part) target && !cast(MeshDeformer) target)
                    throw new Exception(bw ~ ": deform needs a Part or MeshDeformer");
            } else if (!target.hasProperty(prop)) {
                throw new Exception(bw ~ ": node has no property " ~ prop);
            }
            if (param.getBinding(target, prop))
                throw new Exception(bw ~ ": duplicate binding");

            ParameterBinding binding = param.createBinding(target, prop, false);
            binding.clear();

            ref DataNode values = req(b, "values", bw);
            if (!values.isArray || values.length != xCount)
                throw new Exception(bw ~ format(".values: expected %d columns (X axis points)", xCount));
            foreach (x; 0 .. xCount) {
                ref DataNode col = values[x];
                if (!col.isArray || col.length != yCount)
                    throw new Exception(bw ~ format(".values[%d]: expected %d entries (Y axis points)", x, yCount));
                foreach (y; 0 .. yCount) {
                    ref DataNode v = col[y];
                    if (v.isType(DataNodeType.undefined))
                        continue;   // unset keypoint, interpolated by the SDK
                    string vw = format("%s.values[%d][%d]", bw, x, y);
                    if (isDeform) {
                        auto db = cast(DeformationParameterBinding) binding;
                        vec2[] offs = readVec2s(v, vw);
                        if (offs.length != (cast(IDeformable) target).deformPoints.length)
                            throw new Exception(vw ~ ": one offset per mesh vertex is required");
                        db.update(vec2u(x, y), offs);
                    } else {
                        (cast(ValueParameterBinding) binding).setValue(vec2u(x, y), num(v));
                    }
                }
            }
            if (has(b, "interpolation")) {
                string mode = b["interpolation"].text.idup;
                binding.interpolateMode = mode == "nearest" ? InterpolateMode.nearest : InterpolateMode.linear;
            }
            param.addBinding(binding);
        }
    }
    return param;
}

public int cmdBuild(string planPath, string outPath) {
    DataNode plan = readJsonFile(planPath);
    if (req(plan, "planVersion", "plan").text != "0.5.0")
        throw new Exception("unsupported planVersion " ~ plan["planVersion"].text.idup ~ " (supported: 0.5.0)");
    string baseDir = dirOf(planPath);

    Puppet puppet = nogc_new!Puppet();
    puppet.root.localZSort = 0;   // see the zsort note in the node loop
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
    static struct PhysicsLink { SimplePhysics node; int parameter; string where; }
    PhysicsLink[] physicsLinks;
    MaskSpec[] maskSpecs;
    foreach (i, ref n; req(plan, "nodes", "plan").array) {
        string where = format("nodes[%d]", i);
        Node parent = puppet.root;
        if (has(n, "parent")) {
            int pi = inum(n["parent"]);
            if (pi < 0 || pi >= nodes.length)
                throw new Exception(where ~ ": parent must reference an earlier node");
            parent = nodes[pi];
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
                if (has(n, "zsort"))
                    part.localZSort = inum(n["zsort"]);
                if (has(n, "masks"))
                    foreach (mi, ref m; n["masks"].array) {
                        string mw = format("%s.masks[%d]", where, mi);
                        int src = inum(req(m, "source", mw));
                        if (src < 0 || src >= nodes.length || !cast(Visual) nodes[src])
                            throw new Exception(mw ~ ".source: must reference an earlier Part");
                        string mode = req(m, "mode", mw).text.idup;
                        if (mode != "mask" && mode != "dodge")
                            throw new Exception(mw ~ ".mode: unknown mode " ~ mode);
                        maskSpecs ~= MaskSpec(part, cast(Visual) nodes[src], mode == "dodge" ? MaskingMode.dodge : MaskingMode.mask);
                    }
                node = part;
                break;
            case "MeshDeformer":
                ref DataNode dm = req(n, "mesh", where);
                MeshData dmd = MeshData(readVec2s(req(dm, "vertices", where ~ ".mesh"), where ~ ".mesh.vertices"),
                    readVec2s(req(dm, "vertices", where ~ ".mesh"), where ~ ".mesh.vertices"),
                    readIndices(req(dm, "indices", where ~ ".mesh"), where ~ ".mesh.indices"));
                foreach (idx; dmd.indices)
                    if (idx >= dmd.vertices.length)
                        throw new Exception(where ~ format(": index %d out of range", idx));
                // Its constructor is not @nogc, so nogc_new refuses it; allocate
                // the way the SDK's own node registry does.
                auto deformer = new(nu_mallocT!MeshDeformer()) MeshDeformer(parent);
                deformer.mesh = Mesh.fromMeshData(dmd);
                node = deformer;
                break;
            case "SimplePhysics":
                // Parameter is linked after parameters are built (below).
                auto phys = nogc_new!SimplePhysics(parent);
                string model = req(n, "model", where).text.idup;
                if (model == "pendulum") phys.modelType = PhysicsModel.Pendulum;
                else if (model == "spring_pendulum") phys.modelType = PhysicsModel.SpringPendulum;
                else throw new Exception(where ~ ": unsupported physics model " ~ model);
                string mapMode = req(n, "mapMode", where).text.idup;
                switch (mapMode) {
                    case "angle_length": phys.mapMode = ParamMapMode.AngleLength; break;
                    case "length_angle": phys.mapMode = ParamMapMode.LengthAngle; break;
                    case "xy": phys.mapMode = ParamMapMode.XY; break;
                    case "yx": phys.mapMode = ParamMapMode.YX; break;
                    default: throw new Exception(where ~ ": unsupported map mode " ~ mapMode);
                }
                phys.gravity = num(req(n, "gravity", where));
                phys.length = num(req(n, "length", where));
                phys.frequency = num(req(n, "frequency", where));
                phys.angleDamping = num(req(n, "angleDamping", where));
                phys.lengthDamping = num(req(n, "lengthDamping", where));
                phys.outputScale = readVec2(req(n, "outputScale", where), where ~ ".outputScale");
                ref DataNode lo = req(n, "localOnly", where);
                if (!lo.isType(DataNodeType.boolean_))
                    throw new Exception(where ~ ".localOnly: expected a boolean");
                phys.localOnly = lo.tryCoerce!bool(false);
                physicsLinks ~= PhysicsLink(phys, inum(req(n, "parameter", where)), where);
                node = phys;
                break;
            default:
                throw new Exception(where ~ ": unsupported node type " ~ type);
        }
        node.name = nstring(req(n, "name", where).text);
        // Node's zsort base defaults to float.init (NaN) at the pin, and a
        // NaN anywhere up the tree makes every descendant's zSort NaN, which
        // turns the draw sort into a no-op. Every node gets an explicit value.
        if (!cast(Part) node)
            node.localZSort = 0;
        if (has(n, "translation")) {
            vec2 t = readVec2(n["translation"], where ~ ".translation");
            node.localTransform.translation = vec3(t.x, t.y, 0);
        }
        nodes ~= node;
    }

    // Parameters, with their bindings, through the official object model.
    if (has(plan, "parameters")) {
        foreach (i, ref p; plan["parameters"].array)
            puppet.addParameter(buildParameter(p, nodes, format("parameters[%d]", i)));
    }
    foreach (link; physicsLinks) {
        if (link.parameter < 0 || link.parameter >= puppet.parameters.length)
            throw new Exception(link.where ~ ": parameter index out of range");
        link.node.param = puppet.parameters[link.parameter];
    }
    Animation[] animations;
    if (has(plan, "animations"))
        foreach (i, ref a; plan["animations"].array)
            animations ~= buildAnimation(a, puppet.parameters, format("animations[%d]", i));

    // Payload via the official serializer.
    DataNode root = DataNode.createObject();
    puppet.serialize(root);
    // Masks: Visual keeps its mask list private and has no API to add one, so
    // the SDK's own MaskBinding serializer writes each binding into its
    // Part's serialized object, where Part.onSerialize puts "masks" (ADR-0012).
    foreach (target; maskSpecs) {
        if (target.done) continue;
        DataNode list = DataNode.createArray();
        foreach (ref m; maskSpecs)
            if (m.part is target.part) {
                MaskBinding mb;
                mb.maskSrcGUID = m.source.guid;
                mb.mode = m.mode;
                list ~= mb.serialize();
                m.done = true;
            }
        auto guid = target.part.guid.toString();
        if (!setInTree(root[INP_TAG_PAYLOAD]["nodes"], guid[].idup, "masks", list))
            throw new Exception("masked part not found in the serialized tree");
    }
    if (animations.length) {
        DataNode list = DataNode.createArray();
        foreach (ref an; animations)
            list ~= an.serialize();
        root[INP_TAG_PAYLOAD]["animations"] = list;
    }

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
    if (auto phys = cast(SimplePhysics) node) {
        o ~= `,"physics":{"parameter":`;
        if (phys.param) jsonString(o, phys.param.name[]); else o ~= "null";
        o ~= `,"model":`;
        jsonString(o, cast(string) phys.modelType);
        o ~= `,"mapMode":`;
        jsonString(o, cast(string) phys.mapMode);
        o ~= format(`,"gravity":%.9g,"length":%.9g,"frequency":%.9g,"angleDamping":%.9g,"lengthDamping":%.9g,"outputScale":[%.9g,%.9g],"localOnly":%s}`,
            phys.gravity, phys.length, phys.frequency, phys.angleDamping, phys.lengthDamping,
            phys.outputScale.x, phys.outputScale.y, phys.localOnly ? "true" : "false");
    }
    if (auto deformer = cast(MeshDeformer) node) {
        MeshData dmd = MeshData(deformer.mesh);
        o ~= format(`,"mesh":{"vertices":%d,"triangles":%d}`, dmd.vertices.length, dmd.indices.length / 3);
    }
    if (auto part = cast(Part) node) {
        MeshData md = MeshData(part.mesh);
        o ~= format(`,"zsort":%.9g,"mesh":{"vertices":%d,"triangles":%d}`, part.localZSort, md.vertices.length, md.indices.length / 3);
        o ~= `,"textureSlots":[`;
        bool first = true;
        foreach (tex; part.textures) {
            if (!tex)
                continue;
            if (!first) o ~= ",";
            first = false;
            o ~= format("%d", node.puppet.getTextureSlotIndexFor(tex));
        }
        o ~= `],"masks":[`;
        foreach (mi, m; part.masks) {
            if (mi) o ~= ",";
            o ~= `{"source":`;
            if (m.maskSrc) jsonString(o, m.maskSrc.name[]); else o ~= "null";
            o ~= format(`,"mode":"%s"}`, m.mode == MaskingMode.dodge ? "dodge" : m.mode == MaskingMode.mask ? "mask" : "none");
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

immutable string[] INTERPOLATION = ["nearest", "linear", "stepped", "quadratic", "cubic"];
immutable string[] MERGE_MODE = ["additive", "weighted", "multiplicative", "forced", "passthrough"];

uint enumIndex(immutable string[] names, string value, string where) {
    foreach (i, n; names) if (n == value) return cast(uint) i;
    throw new Exception(where ~ ": unknown value " ~ value);
}

/**
    Builds an official `Animation` (lanes, keyframes). The pinned Puppet has
    no API to attach animations (`animations_` is private and read-only), so
    the bridge serializes them with the SDK's own `Animation.onSerialize` and
    puts the result under the payload's "animations" key, the key
    `Puppet.onSerialize` writes (ADR-0011).
*/
Animation buildAnimation(ref DataNode a, Parameter[] params, string where) {
    Animation anim;
    anim.timestep = num(req(a, "timestep", where));
    anim.length = inum(req(a, "length", where));
    anim.leadIn = has(a, "leadIn") ? inum(a["leadIn"]) : -1;
    anim.leadOut = has(a, "leadOut") ? inum(a["leadOut"]) : -1;
    anim.additive = has(a, "additive") ? a["additive"].tryCoerce!bool(false) : false;
    anim.animationWeight = has(a, "weight") ? num(a["weight"]) : 1;
    if (!(anim.timestep > 0)) throw new Exception(where ~ ".timestep: must be > 0");
    if (anim.length < 1) throw new Exception(where ~ ".length: must be >= 1");
    foreach (li, ref l; req(a, "lanes", where).array) {
        string lw = format("%s.lanes[%d]", where, li);
        int pi = inum(req(l, "parameter", lw));
        if (pi < 0 || pi >= params.length) throw new Exception(lw ~ ": parameter index out of range");
        int axis = inum(req(l, "axis", lw));
        if (axis < 0 || axis > 1 || (axis == 1 && !params[pi].isVec2))
            throw new Exception(lw ~ ".axis: out of range for the parameter");
        AnimationLane lane;
        lane.paramRef = new AnimationParameterRef(params[pi], axis);
        lane.interpolation = cast(InterpolateMode) enumIndex(INTERPOLATION, req(l, "interpolation", lw).text.idup, lw ~ ".interpolation");
        lane.mergeMode = has(l, "mergeMode") ? cast(ParamMergeMode) enumIndex(MERGE_MODE, l["mergeMode"].text.idup, lw ~ ".mergeMode") : ParamMergeMode.forced;
        int last = -1;
        foreach (ki, ref k; req(l, "keyframes", lw).array) {
            string kw = format("%s.keyframes[%d]", lw, ki);
            Keyframe kf;
            kf.frame = inum(req(k, "frame", kw));
            kf.value = num(req(k, "value", kw));
            kf.tension = has(k, "tension") ? num(k["tension"]) : 0.5;
            if (kf.frame <= last || kf.frame > anim.length)
                throw new Exception(kw ~ ".frame: frames must rise strictly and not pass length");
            last = kf.frame;
            lane.frames ~= kf;
        }
        if (!lane.frames.length) throw new Exception(lw ~ ".keyframes: need at least one");
        anim.lanes ~= lane;
    }
    return anim;
}

void describeAnimations(ref Appender!string o, Puppet puppet) {
    o ~= "[";
    foreach (i, ref an; puppet.animations) {
        if (i) o ~= ",";
        o ~= format(`{"timestep":%.9g,"length":%d,"leadIn":%d,"leadOut":%d,"additive":%s,"weight":%.9g,"lanes":[`,
            an.timestep, an.length, an.leadIn, an.leadOut, an.additive ? "true" : "false", an.animationWeight);
        foreach (li, ref lane; an.lanes) {
            if (li) o ~= ",";
            o ~= `{"parameter":`;
            if (lane.paramRef && lane.paramRef.targetParam) jsonString(o, lane.paramRef.targetParam.name[]); else o ~= "null";
            o ~= format(`,"axis":%d,"interpolation":"%s","mergeMode":"%s","keyframes":%d}`,
                lane.paramRef ? lane.paramRef.targetAxis : -1, INTERPOLATION[lane.interpolation], MERGE_MODE[lane.mergeMode], lane.frames.length);
        }
        o ~= "]}";
    }
    o ~= "]";
}

void describeParameters(ref Appender!string o, Puppet puppet) {
    o ~= `[`;
    foreach (i, p; puppet.parameters) {
        if (i) o ~= ",";
        o ~= `{"name":`;
        jsonString(o, p.name[]);
        o ~= format(`,"isVec2":%s,"min":[%.9g,%.9g],"max":[%.9g,%.9g],"defaults":[%.9g,%.9g],"axisPoints":[`,
            p.isVec2 ? "true" : "false", p.min.x, p.min.y, p.max.x, p.max.y, p.defaults.x, p.defaults.y);
        foreach (a; 0 .. 2) {
            if (a) o ~= ",";
            o ~= "[";
            foreach (k, v; p.axisPoints[a][]) {
                if (k) o ~= ",";
                o ~= format("%.9g", v);
            }
            o ~= "]";
        }
        o ~= `],"bindings":[`;
        foreach (bi, b; p.bindings[]) {
            if (bi) o ~= ",";
            o ~= `{"node":`;
            Node bn = b.getNode();
            if (bn) jsonString(o, bn.name[]); else o ~= "null";
            o ~= `,"property":`;
            jsonString(o, b.getName());
            o ~= format(`,"setCount":%d}`, b.getSetCount());
        }
        o ~= "]}";
    }
    o ~= "]";
}

// World-space vertex positions of every Part after an update: exactly what
// the SDK hands a renderer through its DrawList.
void describeGeometry(ref Appender!string o, Node node, ref bool first) {
    if (auto part = cast(Part) node) {
        if (!first) o ~= ",";
        first = false;
        o ~= `{"name":`;
        jsonString(o, node.name[]);
        // Parameter-driven transform offset (what value bindings write).
        auto off = part.localTransformOffset;
        o ~= format(`,"offset":{"translation":[%.6g,%.6g],"rotation":%.6g}`,
            off.translation.x, off.translation.y, off.rotation.z);
        o ~= `,"vertices":[`;
        // After update, Part.deformPoints holds the deformed points with the
        // world matrix applied (DeformedMesh.pushMatrix), i.e. what the
        // DrawList receives.
        foreach (k, v; part.deformPoints) {
            if (k) o ~= ",";
            o ~= format("%.6g,%.6g", v.x, v.y);
        }
        o ~= "]}";
    }
    foreach (child; node.children)
        describeGeometry(o, child, first);
}

public Puppet loadPuppet(string path, out string error) {
    ubyte[] raw = cast(ubyte[]) std.file.read(path);
    ubyte[] data = numemCopy(raw);
    auto ms = new MemoryStream(data);
    auto res = Puppet.fromStream(ms);
    if (!res) {
        error = res.error.idup;
        return null;
    }
    return res.get();
}

/**
    `pose <file> [<param>=<x>,<y> ...]`: load, set parameter values, run one
    update, and print each Part's world-space vertices.
*/
public int cmdPose(string path, string[] assignments) {
    string error;
    Puppet puppet = loadPuppet(path, error);
    if (!puppet) {
        stderr.writeln("error: load failed: ", error);
        return 2;
    }
    foreach (a; assignments) {
        import std.string : indexOf, lastIndexOf;
        import std.conv : to;
        auto eq = a.lastIndexOf('=');
        if (eq < 0) throw new Exception("bad assignment " ~ a);
        string name = a[0 .. eq], val = a[eq + 1 .. $];
        auto comma = val.indexOf(',');
        vec2 v = comma < 0 ? vec2(val.to!float, 0) : vec2(val[0 .. comma].to!float, val[comma + 1 .. $].to!float);
        Parameter found;
        foreach (p; puppet.parameters)
            if (p.name[] == name) found = p;
        if (!found) throw new Exception("no parameter named " ~ name);
        found.value = v;
    }
    // A static pose: physics drivers would overwrite the parameters they drive.
    puppet.enableDrivers = false;
    puppet.update(1.0f / 60.0f);
    Appender!string o;
    o ~= `{"parts":[`;
    bool first = true;
    describeGeometry(o, puppet.root, first);
    o ~= "]}";
    writeln(o[]);
    return 0;
}

vec2 parseValue(string val) {
    import std.string : indexOf;
    import std.conv : to;
    auto comma = val.indexOf(',');
    return comma < 0 ? vec2(val.to!float, 0) : vec2(val[0 .. comma].to!float, val[comma + 1 .. $].to!float);
}

public Parameter findParam(Puppet puppet, string name) {
    foreach (p; puppet.parameters)
        if (p.name[] == name) return p;
    throw new Exception("no parameter named " ~ name);
}

public void centroids(ref Appender!string o, Node node, ref bool first) {
    if (auto part = cast(Part) node) {
        if (!first) o ~= ",";
        first = false;
        vec2 c = vec2(0, 0);
        foreach (v; part.deformPoints) c = c + v;
        if (part.deformPoints.length) c = c / cast(float) part.deformPoints.length;
        jsonString(o, node.name[]);
        o ~= format(`:[%.6g,%.6g]`, c.x, c.y);
    }
    foreach (child; node.children)
        centroids(o, child, first);
}

/**
    `simulate <file> <frames> <dt> [<param>=<x>[,<y>] ...]`: load, run one
    update at rest (frame 0), then hold the given parameter values (a step
    input) for `frames` more updates of `dt` seconds each. Prints, per frame,
    every parameter's value (physics drivers write theirs) and every Part's
    vertex centroid.
*/
public int cmdSimulate(string path, string framesArg, string dtArg, string[] assignments) {
    import std.conv : to;
    import std.string : lastIndexOf;
    string error;
    Puppet puppet = loadPuppet(path, error);
    if (!puppet) {
        stderr.writeln("error: load failed: ", error);
        return 2;
    }
    int frames = framesArg.to!int;
    float dt = dtArg.to!float;
    Appender!string o;
    o ~= `{"frames":[`;
    foreach (f; 0 .. frames + 1) {
        if (f == 1) {
            foreach (a; assignments) {
                auto eq = a.lastIndexOf('=');
                if (eq < 0) throw new Exception("bad assignment " ~ a);
                findParam(puppet, a[0 .. eq]).value = parseValue(a[eq + 1 .. $]);
            }
        }
        // Inputs are held: set them again each frame (drivers may only write their own outputs).
        if (f >= 1)
            foreach (a; assignments) {
                auto eq = a.lastIndexOf('=');
                findParam(puppet, a[0 .. eq]).value = parseValue(a[eq + 1 .. $]);
            }
        puppet.update(dt);
        if (f) o ~= ",";
        o ~= `{"params":{`;
        foreach (i, p; puppet.parameters) {
            if (i) o ~= ",";
            jsonString(o, p.name[]);
            o ~= format(`:[%.6g,%.6g]`, p.value.x, p.value.y);
        }
        o ~= `},"parts":{`;
        bool first = true;
        centroids(o, puppet.root, first);
        o ~= "}}";
    }
    o ~= "]}";
    writeln(o[]);
    return 0;
}

/**
    `animate <file> <index> <frames> <dt> [loop]`: plays animation `index`
    with physics drivers on. The pinned `AnimationPlayer` cannot be used: it
    looks animations up by name, a lookup that is commented out at the pin
    (animations carry no name), and player.d is not compiled into the
    library. This mirrors `AnimationPlayback.update`/`render`: each frame the
    lanes are evaluated with the SDK's `AnimationLane.get` at the current
    (fractional) frame and pushed with `Parameter.pushIOffsetAxis`; looping
    wraps from the lead-out (or the end) back to the lead-in (or 0); a
    non-looping animation holds its last frame. Prints per frame the
    animation frame, parameter values and Part centroids.
*/
public int cmdAnimate(string path, string indexArg, string framesArg, string dtArg, bool loop) {
    import std.conv : to;
    import std.math : round;
    string error;
    Puppet puppet = loadPuppet(path, error);
    if (!puppet) {
        stderr.writeln("error: load failed: ", error);
        return 2;
    }
    int index = indexArg.to!int;
    if (index < 0 || index >= puppet.animations.length)
        throw new Exception(format("no animation %d (puppet has %d)", index, puppet.animations.length));
    Animation* an = &puppet.animations[index];
    foreach (ref lane; an.lanes)
        if (!lane.paramRef || !lane.paramRef.targetParam)
            throw new Exception("animation lane has no parameter after load");
    int frames = framesArg.to!int;
    float dt = dtArg.to!float;
    int loopBegin = an.leadIn > 0 && an.leadIn + 1 < an.length ? an.leadIn : 0;
    int loopEnd = an.leadOut > 0 && an.leadOut + 1 < an.length ? an.leadOut : an.length;
    float time = 0;
    Appender!string o;
    o ~= `{"frames":[`;
    foreach (f; 0 .. frames + 1) {
        if (f) {
            time += dt;
            int frame = cast(int) round(time / an.timestep);
            if (loop && frame >= loopEnd)
                time = loopBegin * an.timestep;
            else if (frame + 1 >= an.length)
                time = (an.length - 1) * an.timestep;
        }
        float hframe = time / an.timestep;
        foreach (ref lane; an.lanes)
            lane.paramRef.targetParam.pushIOffsetAxis(lane.paramRef.targetAxis, lane.get(hframe), lane.mergeMode);
        puppet.update(dt);
        if (f) o ~= ",";
        o ~= format(`{"frame":%.6g,"params":{`, hframe);
        foreach (i, p; puppet.parameters) {
            if (i) o ~= ",";
            jsonString(o, p.name[]);
            o ~= format(`:[%.6g,%.6g]`, p.value.x, p.value.y);
        }
        o ~= `},"parts":{`;
        bool first = true;
        centroids(o, puppet.root, first);
        o ~= "}}";
    }
    o ~= "]}";
    writeln(o[]);
    return 0;
}

public void collectParts(Node node, ref Part[] parts) {
    if (auto part = cast(Part) node) parts ~= part;
    foreach (child; node.children) collectParts(child, parts);
}

/**
    `draw <file.inp2> [<param>=<x>[,<y>] ...]`: loads, sets parameters, runs
    one update (drivers off) and the official `Puppet.draw`, then prints the
    DrawList: every command (draw state, blend mode, mask mode, index range)
    with the Part whose mesh allocation it draws, in draw order. Parts
    allocate in tree pre-order during postUpdate, which is how allocations
    are matched to Parts (checked against vertex counts).
*/
public int cmdDraw(string path, string[] assignments) {
    import std.string : lastIndexOf;
    string error;
    Puppet puppet = loadPuppet(path, error);
    if (!puppet) {
        stderr.writeln("error: load failed: ", error);
        return 2;
    }
    foreach (a; assignments) {
        auto eq = a.lastIndexOf('=');
        if (eq < 0) throw new Exception("bad assignment " ~ a);
        findParam(puppet, a[0 .. eq]).value = parseValue(a[eq + 1 .. $]);
    }
    puppet.enableDrivers = false;
    puppet.update(1.0f / 60.0f);
    puppet.draw(1.0f / 60.0f);
    DrawList dl = puppet.drawList;
    Part[] parts;
    collectParts(puppet.root, parts);
    auto allocs = dl.allocations;
    if (allocs.length != parts.length)
        throw new Exception(format("%d draw list allocations for %d parts", allocs.length, parts.length));
    foreach (i, ref al; allocs)
        if (al.vtxCount != parts[i].deformPoints.length)
            throw new Exception("allocation order does not match the part tree");
    immutable string[] STATES = ["normal", "defineMask", "maskedDraw", "compositeBegin", "compositeEnd", "compositeBlit"];
    immutable string[] MASKS = ["none", "mask", "dodge"];
    Appender!string o;
    o ~= `{"commands":[`;
    bool first = true;
    foreach (ref cmd; dl.commands) {
        if (!first) o ~= ",";
        first = false;
        o ~= `{"part":`;
        bool found = false;
        foreach (i, ref al; allocs)
            if (cmd.elemCount && al.idxOffset == cmd.idxOffset && al.vtxOffset == cmd.vtxOffset) {
                jsonString(o, parts[i].name[]);
                found = true;
                break;
            }
        if (!found) o ~= "null";
        o ~= format(`,"state":"%s","blend":%d,"mask":"%s","elements":%d}`,
            cmd.state < STATES.length ? STATES[cmd.state] : "unknown", cast(uint) cmd.blendMode,
            cmd.maskMode < MASKS.length ? MASKS[cmd.maskMode] : "unknown", cmd.elemCount);
    }
    o ~= `],"vertices":`;
    o ~= format("%d", dl.vertices.length);
    o ~= `,"indices":`;
    o ~= format("%d", dl.indices.length);
    o ~= "}";
    writeln(o[]);
    return 0;
}

public int cmdInspect(string path) {
    Appender!string o;
    string error;
    Puppet puppet = loadPuppet(path, error);
    if (!puppet) {
        o ~= `{"loaded":false,"error":`;
        jsonString(o, error);
        o ~= "}";
        writeln(o[]);
        return 2;
    }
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
    o ~= `,"parameters":`;
    describeParameters(o, puppet);
    o ~= `,"animations":`;
    describeAnimations(o, puppet);
    o ~= `,"messages":[],"reserialized":`;
    DataNode again = DataNode.createObject();
    puppet.serialize(again);
    dump(o, again);
    o ~= "}";
    writeln(o[]);
    return 0;
}
