add("Yamaha R1", "998 cc crossplane four, 13,750 rpm", [](EngineSpec& s) {
    s.reductionStart = true; s.caseLevel = 0.10; s.starterDecay = 20; s.startOpen = 1;
    s.spragStart = true; s.startLoud = 1.1; s.startHiss = 0.25; s.fadeCrank = true;
    // 2009 YZF-R1, 1-3-2-4: 270, 180, 90, 180 degrees. Listed in that order: cylinder 1, 3, 2, 4.
    s.cyl = layout({0, 270, 450, 540}, {0}, {0.51, 0.42, 0.46, 0.54});
    s.litres = 0.998; s.boreStroke = 78 / 52.2; s.compression = 12.7; s.rodRatio = 2;
    s.idle = 1200; s.redline = 13750; s.inertia = 0.031;
    s.breath = 1.3; s.evo = 120; s.evc = 382; s.ivo = 338; s.ivc = 602; s.friction = 1.25; s.burnVar = 0.125; s.topVar = 1.3;
    s.headerDia = 0.037;
    s.exhaust = {{0.55, 0.051, 11000, 0.98}, {0.38, 0.106, 4600, 0.955}, {0.16, 0.052, 7700, 0.98}};
    s.steep = 1.1; s.topRasp = 0.10; s.airHz = 7200; s.idleEdge = 4.1; s.deep = 0.14;
    s.exNoise = 0.6; s.idleHiss = 0.03; s.intakeHiss = 0.5; s.crackle = 0.08; s.catalyst = 0.8; s.brakeCrackle = 0;
    s.runnerLen = 0.17; s.plenum = 2.8; s.ductLen = 0.36; s.inLevel = 0.25; s.mechLevel = 0.13;
    s.block = {{950, 2200, 3900}};
    s.mass = 281; s.vmax = 313; s.spread = 2.6; s.shiftTime = 0.12; s.grip = 1; s.squeal = 0.7; s.pedalTime = 0.13;
});
