add("Ducati Monster 900", "904 cc desmo L-twin, dry clutch rattle", [](EngineSpec& s) {
    s.reductionStart = true; s.caseLevel = 0.04; s.starterDecay = 20; s.startOpen = 1; s.coldTurns = 2;
    s.spragStart = true; s.startLoud = 1.1; s.startHiss = 0.25; s.fadeCrank = true;
    // 1993-1999, carburettors. 92 x 68 mm, 90 degrees, one shared crankpin: firing gaps of 270 and 450 degrees.
    // Each cylinder has its own pipe and muffler, joined by a crossover under the engine.
    s.cyl = layout({0, 270}, {0, 1}, {0.55, 0.72});
    s.litres = 0.904; s.boreStroke = 1.353; s.compression = 9.2; s.idle = 1200; s.redline = 9000; s.inertia = 0.055;
    s.breath = 1.8; s.friction = 0.6; s.evo = 122; s.evc = 380; s.ivo = 340; s.ivc = 592; s.burnVar = 0.07; s.topVar = 0.5; s.burnDur = 60;
    s.headerDia = 0.0375;
    s.exhaust = {{0.55, 0.0375, 11000, 0.98}, {0.42, 0.095, 6500, 0.95}, {0.08, 0.042, 12000, 0.99}};
    s.crossAfter = 0; s.crossMix = 0.40; s.steep = 1.25; s.exNoise = 1.2; s.crackle = 0.40;
    s.runnerLen = 0.18; s.plenum = 0.8; s.ductLen = 0.18;
    s.inLevel = 0.45; s.mechLevel = 0.28;      // air-cooled fins and desmo rockers: a busy top end
    s.dryClutch = 0.4;
    s.mass = 280; s.vmax = 208; s.gears = 6; s.spread = 2.9; s.shiftTime = 0.14;    // with rider; tops out near 200 km/h
    s.block = {{950, 2100, 4100}};
    s.grip = 0.95; s.squeal = 0.7; s.pedalTime = 0.14;
});
