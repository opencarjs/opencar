add("Cosworth DFV V8", "3.0 L flat-plane, 1970s Formula One, open pipes", [](EngineSpec& s) {
    s.reductionStart = true; s.startLoud = 3.6; s.caseLevel = 0.25;
    // A flat crank makes two even four-cylinders, each with its own four-into-one and long open tailpipe.
    s.cyl = layout(even(8), {0, 1}, {0.54, 0.545, 0.55, 0.535, 0.54, 0.55, 0.545, 0.535});
    s.litres = 2.993; s.boreStroke = 85.67 / 64.9; s.compression = 11; s.rodRatio = 2.0;
    s.idle = 1800; s.redline = 10500; s.inertia = 0.055;
    s.breath = 1.6; s.evo = 113; s.evc = 390; s.ivo = 329; s.ivc = 605; s.burnVar = 0.04; s.burnDur = 54; s.friction = 0.65;
    s.headerDia = 0.044;
    s.exhaust = {{0.29, 0.080, 11000, 0.99}, {0.40, 0.062, 11000, 0.99}};
    s.stackSpacing = 0.44; s.steep = 1.15; s.exNoise = 0.6; s.crackle = 0.6;
    s.runnerLen = 0.30; s.plenum = 12; s.ductLen = 0.18; s.inLevel = 0.70; s.mechLevel = 0.18; s.gearWhine = 0.7;
    s.block = {{1300, 2700, 5000}};
    s.mass = 660; s.vmax = 300; s.gears = 5; s.spread = 2.7; s.shiftTime = 0.12;
    s.grip = 1.45; s.squeal = 0.6; s.pedalTime = 0.12;
});
