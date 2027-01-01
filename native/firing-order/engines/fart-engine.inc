add("Fart Engine", "100 cc natural gas single, one loose valve, no muffler", [](EngineSpec& s) {
    s.reductionStart = false;
    s.kind = Kind::TwoStroke;
    s.cyl = layout({0}, {0}, {0.05});
    s.litres = 0.10; s.compression = 7; s.idle = 1500; s.redline = 8000; s.inertia = 0.006; s.friction = 1.5;
    s.breath = 1.6; s.evo = 86; s.ivo = 116; s.burnVar = 0.25; s.burnDur = 60; s.flap = true;
    s.headerDia = 0.040;
    s.exhaust = {{0.10, 0.034, 2600, 0.90}, {0.05, 0.045, 2600, 0.90}};
    s.crackle = 0.4;
    s.runnerLen = 0.12; s.plenum = 0.6; s.ductLen = 0.25; s.inLevel = 0; s.mechLevel = 0;
    s.mass = 80; s.vmax = 40; s.gears = 3; s.spread = 3.4; s.shiftTime = 0.15; s.grip = 0.70; s.squeal = 0; s.pedalTime = 0.10;
});
