add("VW Type 1 Flat-four", "1.6 L air-cooled bus engine, putters and clatters", [](EngineSpec& s) {
    s.reductionStart = true; s.startFast = 250; s.startOpen = 1;
    s.caseLevel = 0.15; s.starterDecay = 20; s.startLoud = 1.1;
    // Fires 1-4-3-2. The front cylinders (1, 3) reach the muffler through the heat exchangers, the rear ones directly.
    s.cyl = layout(even(4), {0}, {0.85, 0.25, 0.88, 0.23});
    s.litres = 1.584; s.boreStroke = 1.24; s.compression = 7.5; s.rodRatio = 1.99; s.idle = 850; s.redline = 4800; s.inertia = 0.13;
    s.breath = 0.70; s.evo = 135.5; s.evc = 364; s.ivo = 352.5; s.ivc = 577; s.burnDur = 62;
    s.burnVar = 0.25;                          // one small carburettor feeds all four through long pipes
    s.friction = 1.8;                          // includes the cooling fan
    s.headerDia = 0.034;
    s.exhaust = {{0.50, 0.130, 2600, 0.93}, {0.22, 0.040, 8000, 0.97}};    // straight into the muffler, one tailpipe
    s.steep = 0.9; s.crackle = 0.12; s.runnerLen = 0.28; s.plenum = 0.6; s.ductLen = 0.25;
    s.inLevel = 0.30; s.mechLevel = 0.32; s.gearWhine = 0.3; s.plain = true;
    s.mass = 1350; s.vmax = 103; s.gears = 4; s.spread = 4.63; s.shiftTime = 0.40;    // tops out near 100 km/h
    s.block = {{950, 2100, 3900}};
    s.grip = 0.65;
});
