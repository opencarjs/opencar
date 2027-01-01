add("KTM 790 Duke", "799 cc parallel twin, 75 degree offset crank, 285/435 firing", [](EngineSpec& s) {
    s.reductionStart = true; s.caseLevel = 0.04; s.starterDecay = 20; s.startOpen = 1;
    s.spragStart = true; s.startLoud = 1.1; s.startHiss = 0.25; s.fadeCrank = true;
    // LC8c: crankpins offset 75 degrees give firing gaps of 285 and 435, a V-twin beat on an inline twin.
    s.cyl = layout({0, 285}, {0, 0}, {0.42, 0.50});
    s.litres = 0.799; s.boreStroke = 1.34; s.compression = 12.7; s.rodRatio = 1.9;
    s.idle = 1400; s.redline = 10000; s.inertia = 0.045;
    s.breath = 1.2; s.evo = 118; s.evc = 386; s.ivo = 334; s.ivc = 606; s.friction = 1.3; s.burnVar = 0.035; s.topVar = 0.5;
    s.headerDia = 0.041;
    s.exhaust = {{0.48, 0.046, 11500, 0.985}, {0.36, 0.088, 5000, 0.93}, {0.14, 0.050, 10500, 0.97}};
    s.steep = 1.18; s.exNoise = 0.92; s.crackle = 0.22; s.catalyst = 0.25;
    s.runnerLen = 0.17; s.plenum = 1.8; s.ductLen = 0.32;
    s.inLevel = 0.43; s.mechLevel = 0.17; s.gearWhine = 0.08;
    s.mass = 189; s.vmax = 230; s.gears = 6; s.spread = 2.7; s.shiftTime = 0.07;
    s.block = {{950, 2100, 4100}};
    s.grip = 0.95; s.squeal = 0.7; s.pedalTime = 0.13;
});
