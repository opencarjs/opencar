add("Citroen 2CV Flat-2", "602 cc air-cooled M28/1 flat-twin, one putt per turn", [](EngineSpec& s) {
    s.startFast = 250; s.startOpen = 1; s.caseLevel = 0.15; s.starterDecay = 20; s.startLoud = 1.1;
    s.cyl = layout({0, 360}, {0, 0}, {0.58, 0.62});
    s.litres = 0.602; s.boreStroke = 1.057; s.compression = 8.5; s.idle = 850; s.redline = 6000; s.inertia = 0.08;
    s.breath = 1.1; s.burnDur = 62; s.burnVar = 0.12; s.topVar = 0.45;
    s.walls = 1.4; s.friction = 1.5;           // includes the crank-driven cooling fan
    s.headerDia = 0.034;
    // Both headers meet in the cross-box under the gearbox. A long pipe feeds the rear silencer.
    s.exhaust = {{0.44, 0.110, 2800, 0.93}, {1.65, 0.035, 6800, 0.97}, {0.38, 0.085, 3200, 0.94}, {0.48, 0.032, 7500, 0.97}};
    s.steep = 0.85; s.deep = 0.65; s.runnerLen = 0.21; s.plenum = 0.4; s.ductLen = 0.18;
    s.inLevel = 0.30; s.mechLevel = 0.30; s.chatter = 0.025; s.gearWhine = 0.25;
    s.block = {{1000, 2200, 4100}};
    s.mass = 680; s.vmax = 115; s.gears = 4; s.spread = 3.95; s.shiftTime = 0.42; s.grip = 0.55;
});
