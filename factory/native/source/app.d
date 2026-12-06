/**
    inochi-bridge: the factory's only native component. Links the official
    Inochi2D SDK at the pinned commit (see ../pins.env).

    Commands:
        build <plan.json> <out.inp2>   construct + serialize with the official SDK
        inspect <file.inp2>            load with official Puppet.fromStream, print summary
        dump <file.inp2>               canonical tree returned by the official INP reader
        golden <outdir>                write golden streams with the official writer
        serve                          resident puppet, JSON-lines requests on stdin (server.d)
*/
module app;

import std.stdio;
import compiler : cmdBuild, cmdInspect, cmdPose, cmdSimulate, cmdAnimate, cmdDraw;
import oracle : cmdDump, cmdGolden;
import server : cmdServe;

int main(string[] args) {
    try {
        if (args.length == 4 && args[1] == "build")
            return cmdBuild(args[2], args[3]);
        if (args.length == 3 && args[1] == "inspect")
            return cmdInspect(args[2]);
        if (args.length >= 3 && args[1] == "pose")
            return cmdPose(args[2], args[3 .. $]);
        if (args.length >= 5 && args[1] == "simulate")
            return cmdSimulate(args[2], args[3], args[4], args[5 .. $]);
        if ((args.length == 6 || (args.length == 7 && args[6] == "loop")) && args[1] == "animate")
            return cmdAnimate(args[2], args[3], args[4], args[5], args.length == 7);
        if (args.length >= 3 && args[1] == "draw")
            return cmdDraw(args[2], args[3 .. $]);
        if (args.length == 2 && args[1] == "serve")
            return cmdServe();
        if (args.length == 3 && args[1] == "dump")
            return cmdDump(args[2]);
        if (args.length == 3 && args[1] == "golden")
            return cmdGolden(args[2]);
    } catch (Exception e) {
        stderr.writeln("error: ", e.msg);
        return 1;
    }
    stderr.writeln("usage: inochi-bridge build <plan.json> <out.inp2> | inspect <file> | pose <file> [name=x,y ...] | simulate <file> <frames> <dt> [name=x,y ...] | animate <file> <index> <frames> <dt> [loop] | draw <file> [name=x,y ...] | serve | dump <file> | golden <outdir>");
    return 64;
}
