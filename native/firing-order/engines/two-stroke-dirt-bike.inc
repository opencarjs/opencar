add("Two-stroke Dirt Bike", "200 cc single with an expansion chamber", [](EngineSpec& s) {
    s.reductionStart = true; s.startOpen = 1;
    s.kind = Kind::TwoStroke;
    s.cyl = layout({0}, {0}, {0.34});
    s.litres = 0.20; s.friction = 1.2; s.walls = 0.45; s.boreStroke = 0.92; s.compression = 13; s.idle = 1700; s.redline = 9200; s.inertia = 0.011;
    s.breath = 1.9; s.evo = 86; s.ivo = 116; s.burnVar = 0.10; s.burnDur = 46;
    s.headerDia = 0.040;
    // header, diffuser, belly, baffle cone, stinger, silencer
    s.exhaust = {{0.43, 0.051, 12000, 0.99}, {0.19, 0.069, 12000, 0.99}, {0.08, 0.095, 12000, 0.99},
                 {0.04, 0.052, 12000, 0.99}, {0.135, 0.018, 12000, 0.98}, {0.45, 0.032, 1150, 0.88}};
    s.steep = 1.05; s.exNoise = 0.8; s.puffs = 0.35; s.crackle = 0.08; s.runnerLen = 0.12; s.plenum = 0.6; s.ductLen = 0.25;
    s.inLevel = 0.40; s.mechLevel = 0.05; s.chatter = 0.02; s.mass = 180; s.vmax = 125; s.gears = 5; s.spread = 2.7; s.shiftTime = 0.09;
    s.block = {{1300, 2800, 5000}};
    s.grip = 0.60; s.squeal = 0; s.pedalTime = 0.12;
});
