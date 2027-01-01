add("KTM 690 SMC R", "693 cc LC4 four-stroke single, supermoto thump", [](EngineSpec& s) {
    s.reductionStart = true; s.caseLevel = 0.05; s.starterDecay = 20; s.startOpen = 1;
    s.spragStart = true; s.startLoud = 1.2; s.startHiss = 0.20; s.fadeCrank = true;
    s.coldTurns = 2.2; s.startFast = 150; s.startFlare = 0.1;    // When cold, fire on the second compression stroke.
    s.cyl = layout({0}, {0}, {0.58});
    s.litres = 0.693; s.boreStroke = 105.0 / 80; s.compression = 12.7; s.rodRatio = 1.8;
    s.idle = 1500; s.redline = 8800; s.inertia = 0.032;
    s.breath = 1.5; s.evo = 120; s.evc = 382; s.ivo = 338; s.ivc = 606;
    s.friction = 0.6; s.walls = 0.45; s.burnDur = 58; s.burnVar = 0.04; s.topVar = 0.4;
    s.headerDia = 0.045;
    s.exhaust = {{0.48, 0.048, 12000, 0.985}, {0.40, 0.095, 7400, 0.96}, {0.11, 0.050, 11500, 0.99}};
    s.steep = 1.2; s.deep = 1.35; s.exNoise = 0.85; s.idleHiss = 0.45; s.crackle = 0.65;
    s.runnerLen = 0.16; s.plenum = 1.0; s.ductLen = 0.18;
    s.inLevel = 0.42; s.mechLevel = 0.15; s.gearWhine = 0.06;
    s.mass = 225; s.vmax = 206; s.gears = 6; s.spread = 2.8; s.shiftTime = 0.065;    // with rider, reaches 195 km/h in sixth
    s.block = {{900, 2000, 3900}};
    s.grip = 0.95; s.squeal = 0.7; s.pedalTime = 0.12;
});
