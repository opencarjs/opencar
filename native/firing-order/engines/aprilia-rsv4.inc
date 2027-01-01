add("Aprilia RSV4", "999 cc, 65 degree V4, 14,200 rpm", [](EngineSpec& s) {
    s.reductionStart = true; s.caseLevel = 0.10; s.starterDecay = 20; s.startOpen = 1;
    s.spragStart = true; s.startLoud = 1.1; s.startHiss = 0.25; s.fadeCrank = true;
    // 2017 RR/RF, 1-3-2-4: rear pair, then front pair.
    s.cyl = layout({0, 180, 425, 605}, {0, 0, 1, 1}, {0.32, 0.37, 0.53, 0.46});
    s.litres = 0.999; s.boreStroke = 78 / 52.26; s.compression = 13.5; s.rodRatio = 2;
    s.idle = 1500; s.redline = 14200; s.inertia = 0.024;
    s.breath = 1.35; s.evo = 116; s.evc = 388; s.ivo = 332; s.ivc = 608; s.friction = 1.3; s.burnVar = 0.105; s.topVar = 1.3;
    s.headerDia = 0.038;
    s.exhaust = {{0.42, 0.052, 13000, 0.98}, {0.48, 0.107, 6900, 0.955}, {0.105, 0.054, 13000, 0.99}};
    s.crossAfter = 0; s.crossMix = 0.62; s.steep = 1.0; s.topRasp = 0.08; s.airHz = 8800; s.idleEdge = 4.3; s.deep = 0.24;
    s.exNoise = 0.6; s.idleHiss = 0.03; s.intakeHiss = 0.5; s.crackle = 0.14; s.catalyst = 0.7; s.brakeCrackle = 0;
    s.runnerLen = 0.14; s.plenum = 2.4; s.ductLen = 0.28; s.inLevel = 0.32; s.mechLevel = 0.14;
    s.block = {{1100, 2600, 4600}};
    s.mass = 279; s.vmax = 326; s.spread = 2.6; s.shiftTime = 0.055; s.grip = 1; s.squeal = 0.7; s.pedalTime = 0.13;
});
