add("Cruiser V-twin", "1.8 L, 45 degree, uneven potato-potato beat", [](EngineSpec& s) {
    s.reductionStart = true; s.startHiss = 0.15; s.hissBack = 5; s.startClatter = 1; s.startLoud = 2; s.coldTurns = 2.3;
    s.caseLevel = 0.04; s.startOpen = 1; s.starterDecay = 20; s.starterGear = 0.06;
    // A shared crankpin gives firing gaps of 315 and 405 degrees.
    s.cyl = layout({0, 315}, {0, 0}, {0.37, 0.51});
    s.litres = 1.8; s.boreStroke = 0.9; s.compression = 9.6; s.idle = 780; s.redline = 5600; s.inertia = 0.18;
    s.evo = 116; s.evc = 388; s.ivo = 332; s.ivc = 604; s.burnVar = 0.09;
    s.headerDia = 0.046;
    s.exhaust = {{0.30, 0.060, 12000, 0.98}, {0.26, 0.070, 8300, 0.98}, {0.065, 0.0545, 12000, 0.99}};
    s.steep = 1.4; s.exNoise = 0.9; s.airHz = 8900; s.puffs = 0.6; s.crackle = 0.25; s.inLevel = 0.35; s.mechLevel = 0.08; s.chatter = 0.015;
    s.runnerLen = 0.16; s.plenum = 0.7; s.mass = 400; s.vmax = 185; s.gears = 6; s.spread = 3.3;
    s.block = {{700, 1500, 3100}};
    s.grip = 0.85; s.squeal = 0.7;
});
