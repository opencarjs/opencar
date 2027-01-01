add("Superbike Four", "1.0 L, 14,000 rpm, race can", [](EngineSpec& s) {
    s.reductionStart = true; s.caseLevel = 0.10; s.starterDecay = 20; s.startOpen = 1;
    s.spragStart = true; s.startLoud = 1.1; s.startHiss = 0.25; s.fadeCrank = true;
    s.brakeCrackle = 0;
    s.cyl = layout(even(4), {0}, {0.355, 0.358, 0.354, 0.360});
    s.litres = 1.0; s.boreStroke = 1.55; s.compression = 13; s.rodRatio = 2.0; s.idle = 1300; s.redline = 14000; s.inertia = 0.023;
    s.breath = 1.3; s.evo = 118; s.evc = 386; s.ivo = 334; s.ivc = 606; s.friction = 1.4;
    s.headerDia = 0.036;
    s.exhaust = {{0.44, 0.052, 13000, 0.98}, {0.44, 0.107, 8800, 0.955}, {0.115, 0.054, 13000, 0.99}};
    s.steep = 1.25; s.topRasp = 0; s.airHz = 7800; s.idleHiss = 0.65; s.deep = 0.1; s.crackle = 0.45; s.runnerLen = 0.15; s.plenum = 2.2; s.ductLen = 0.3;
    s.inLevel = 0.45; s.mechLevel = 0.18; s.chatter = 0.03; s.mass = 270; s.vmax = 299; s.gears = 6; s.spread = 2.6; s.shiftTime = 0.055;
    s.block = {{1300, 2700, 4800}};
    s.grip = 1.00; s.tcRetard = 36; s.squeal = 0.7; s.pedalTime = 0.13;
});
