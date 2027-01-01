add("Street Triple", "765 cc inline three, growl low down, howl up top", [](EngineSpec& s) {
    s.reductionStart = true; s.caseLevel = 0.04; s.starterDecay = 20; s.startOpen = 1;
    s.starterGear = 0.20; s.startLoud = 1.15; s.startHiss = 0.20; s.fadeCrank = true;
    // Fires every 240 degrees: 1.5 pulses per turn, between a twin's thump and a four's scream.
    s.cyl = layout(even(3), {0}, {0.360, 0.350, 0.365});
    s.litres = 0.765; s.boreStroke = 1.46; s.compression = 13.2; s.rodRatio = 1.9; s.idle = 1250; s.redline = 12600; s.inertia = 0.021;
    s.breath = 1.25; s.evo = 120; s.evc = 382; s.ivo = 338; s.ivc = 602; s.friction = 1.3; s.burnVar = 0.04; s.topVar = 0.5;
    s.headerDia = 0.038;
    s.exhaust = {{0.42, 0.050, 12000, 0.98}, {0.40, 0.105, 8000, 0.955}, {0.11, 0.050, 12000, 0.99}};
    s.steep = 1.2; s.airHz = 8200; s.idleHiss = 0.55; s.deep = 0.1; s.crackle = 0.5; s.runnerLen = 0.20; s.runnerLoss = 1; s.plenum = 1.8; s.ductLen = 0.3;
    s.inLevel = 0.50; s.mechLevel = 0.18; s.chatter = 0.015; s.gearWhine = 0.15;
    s.mass = 265; s.vmax = 250; s.gears = 6; s.spread = 2.7; s.shiftTime = 0.06;
    s.block = {{1150, 2400, 4400}};
    s.grip = 1.00; s.squeal = 0.7; s.pedalTime = 0.13;
});
