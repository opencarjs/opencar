add("Grand Prix V10", "3.0 L race engine, 18,500 rpm", [](EngineSpec& s) {
    s.reductionStart = true; s.startLoud = 4.8; s.caseLevel = 0.25;
    s.cyl = layout(even(10), {0, 1}, {0.420, 0.421, 0.422, 0.419, 0.420, 0.422, 0.421, 0.419, 0.422, 0.420});
    s.litres = 3.0; s.boreStroke = 2.3; s.compression = 13; s.rodRatio = 2.6; s.idle = 4200; s.redline = 18500; s.inertia = 0.036;
    s.breath = 1.35; s.evo = 112; s.evc = 396; s.ivo = 324; s.ivc = 612; s.burnVar = 0.05; s.burnDur = 60; s.friction = 1.7;
    s.headerDia = 0.050;
    s.exhaust = {{0.22, 0.074, 18000, 0.99}, {0.18, 0.078, 18000, 0.99}};
    s.steep = 1.4; s.exNoise = 0.8; s.crackle = 0.5; s.runnerLen = 0.13; s.plenum = 9; s.ductLen = 0.25;
    s.inLevel = 0.40; s.mechLevel = 0.14; s.gearWhine = 0.9; s.mass = 620; s.vmax = 350; s.gears = 7; s.spread = 3.1; s.shiftTime = 0.045;
    s.block = {{1400, 2900, 5200}};
    s.grip = 1.60; s.pedalTime = 0.12;
});
