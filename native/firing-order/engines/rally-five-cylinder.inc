add("Rally Five-cylinder", "2.2 L turbo, offbeat warble, flutter, bangs", [](EngineSpec& s) {
    s.reductionStart = true; s.startHiss = 0.15; s.hissBack = 5; s.startFlare = 0.6; s.startOpen = 1;
    s.caseLevel = 0.15; s.starterDecay = 20; s.startLoud = 1.65;
    s.cyl = layout(even(5), {0}, {0.40, 0.52, 0.46, 0.58, 0.43});
    s.litres = 2.2; s.boreStroke = 0.94; s.compression = 8.0; s.idle = 1050; s.redline = 8000; s.inertia = 0.11;
    s.evo = 116; s.evc = 386; s.ivo = 334; s.ivc = 600; s.burnVar = 0.07;
    s.headerDia = 0.044;
    s.exhaust = {{0.16, 0.055, 5000, 0.86}, {1.7, 0.080, 10000, 0.98}, {0.5, 0.076, 10000, 0.98}};
    s.steep = 1.25; s.crackle = 1.0; s.exNoise = 1.2;
    s.blown = Blown::Turbo; s.boostBar = 1.5; s.spool = 1.2; s.bov = Valve::Flutter; s.whistle = 1.2;
    s.inLevel = 0.45; s.gearWhine = 0.7; s.mass = 1150; s.vmax = 220; s.gears = 6; s.spread = 3.6; s.shiftTime = 0.12;
    s.grip = 0.95; s.squeal = 0.2; s.pedalTime = 0.14;
});
