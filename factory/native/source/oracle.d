/**
    Raw INP2 stream tools built on the official `inochi2d:inp` package:
    a canonical dump of what the official reader returns, and golden streams
    written by the official writer.

    The canonical dump format is shared with factory/src/inp2/canonical.ts:
        nil        -> null
        bool       -> true / false
        int32      -> {"$i32": n}
        uint32     -> {"$u32": n}
        float32    -> {"$f32": "<8 hex digits of the IEEE-754 bits>"}
        string     -> "json string"
        blob       -> {"$blob": {"length": n, "crc32": "<8 hex digits>"}}
        array      -> [ ... ]
        object     -> {"$object": [["key", value], ...]}   (order preserved)
*/
module oracle;

import std.stdio;
import std.file;
import std.format;
import std.array;

import inp.format;
import nulib.io.stream.memstream;
import nulib.digest.crc : crc32;
import numem.core.memory : nu_malloca;

void jsonString(ref Appender!string o, const(char)[] s) {
    o ~= '"';
    foreach (char c; s) {
        switch (c) {
            case '"': o ~= `\"`; break;
            case '\\': o ~= `\\`; break;
            case '\n': o ~= `\n`; break;
            case '\r': o ~= `\r`; break;
            case '\t': o ~= `\t`; break;
            default:
                if (c < 0x20) o ~= format(`\u%04x`, cast(uint) c);
                else o ~= c; // UTF-8 bytes are passed through unchanged.
        }
    }
    o ~= '"';
}

void dump(ref Appender!string o, ref DataNode n) {
    final switch (n.type) {
        case DataNodeType.undefined:
            o ~= "null";
            return;
        case DataNodeType.boolean_:
            o ~= n.tryCoerce!bool ? "true" : "false";
            return;
        case DataNodeType.int_:
            o ~= format(`{"$i32":%d}`, n.tryCoerce!int);
            return;
        case DataNodeType.uint_:
            o ~= format(`{"$u32":%d}`, n.tryCoerce!uint);
            return;
        case DataNodeType.float_:
            float f = n.tryCoerce!float;
            o ~= format(`{"$f32":"%08x"}`, *cast(uint*)&f);
            return;
        case DataNodeType.string_:
            jsonString(o, n.text);
            return;
        case DataNodeType.blob_:
            o ~= format(`{"$blob":{"length":%d,"crc32":"%08x"}}`, n.blob.length, crc32(n.blob));
            return;
        case DataNodeType.array_:
            o ~= "[";
            foreach (i, ref c; n.array) {
                if (i) o ~= ",";
                dump(o, c);
            }
            o ~= "]";
            return;
        case DataNodeType.object_:
            o ~= `{"$object":[`;
            size_t i;
            foreach (string k, ref DataNode v; n.object) {
                if (i++) o ~= ",";
                o ~= "[";
                jsonString(o, k);
                o ~= ",";
                dump(o, v);
                o ~= "]";
            }
            o ~= "]}";
            return;
    }
}

ubyte[] writeOfficial(ref DataNode node) {
    auto ms = new MemoryStream(64);
    writeINP(ms, node, INPFileFormat.inp2);
    size_t len = cast(size_t) ms.tell();
    ubyte[] buf = new ubyte[len];
    ms.seek(0);
    ms.read(buf);
    return buf;
}

/// Golden cases. Keep in sync with factory/test/fixtures/golden-cases.ts.
DataNode goldenCase(string name) {
    DataNode obj = DataNode.createObject();
    switch (name) {
        case "scalars":
            obj["i"] = DataNode(-42);
            obj["u"] = DataNode(42u);
            obj["f"] = DataNode(1.5f);
            obj["s"] = DataNode("Hello, world!");
            obj["s4"] = DataNode("abcd");
            obj["e"] = DataNode("");
            return obj;
        case "blob":
            ubyte[] hello = cast(ubyte[]) "Hello, world!".dup;
            obj["b"] = DataNode(hello);
            return obj;
        case "nested":
            DataNode inner = DataNode.createArray();
            inner ~= DataNode(2);
            DataNode arr = DataNode.createArray();
            arr ~= DataNode(1);
            arr ~= inner;
            arr ~= DataNode.createObject();
            DataNode b = DataNode.createObject();
            b["c"] = DataNode("x");
            obj["a"] = arr;
            obj["b"] = b;
            obj["d"] = DataNode(3);
            return obj;
        case "bool":
            obj["t"] = DataNode(true);
            obj["f"] = DataNode(false);
            return obj;
        case "nil":
            DataNode arr = DataNode.createArray();
            arr ~= DataNode.init;
            arr ~= DataNode(7);
            obj["n"] = arr;
            return obj;
        case "unicode":
            obj["ключ"] = DataNode("日本語");
            return obj;
        default:
            assert(0, "unknown golden case");
    }
}

immutable string[] GOLDEN_CASES = ["scalars", "blob", "nested", "bool", "nil", "unicode"];

/// `dump <file>`: read with the official readINP and print the canonical tree.
int cmdDump(string path) {
    ubyte[] raw = cast(ubyte[]) std.file.read(path);

    // MemoryStream takes ownership and frees with numem, so hand it numem memory.
    ubyte[] data = nu_malloca!ubyte(raw.length);
    data[] = raw[];
    auto ms = new MemoryStream(data);

    auto fmt = detectFormat(ms);
    auto res = readINP(ms);
    if (!res) {
        stderr.writeln("official reader error: ", res.error);
        return 2;
    }
    auto node = res.get();
    Appender!string o;
    o ~= format(`{"format":%d,"root":`, cast(uint) fmt);
    dump(o, node);
    o ~= "}";
    writeln(o[]);
    return 0;
}

/// `golden <outdir>`: write the golden streams with the official writer.
int cmdGolden(string outDir) {
    mkdirRecurse(outDir);
    foreach (name; GOLDEN_CASES) {
        DataNode node = goldenCase(name);
        std.file.write(outDir ~ "/" ~ name ~ ".inp2", writeOfficial(node));
    }
    return 0;
}
