add("Radial Aircraft", "30 L nine-cylinder and a big propeller", [](EngineSpec& s) {
    s.reductionStart = true; s.coldTurns = 2; s.startFast = 60; s.startFlare = 0.2; s.startOpen = 1; s.startLoud = 1.2; s.startHiss = 0.25;
    s.starterGear = 0.5; s.starterDull = 1800;
    // Fires every second cylinder around the circle: 1-3-5-7-9-2-4-6-8.
    s.cyl = layout(even(9), {0}, {0.35, 0.48, 0.62, 0.75, 0.90, 0.42, 0.55, 0.70, 0.82});
    s.litres = 30; s.boreStroke = 0.89; s.compression = 6.7; s.idle = 520; s.redline = 2400; s.inertia = 11;
    s.evo = 112; s.evc = 390; s.ivo = 338; s.ivc = 600; s.burnVar = 0.13;
    s.headerDia = 0.072;
    s.exhaust = {{0.60, 0.120, 9000, 0.98}, {0.40, 0.120, 9000, 0.98}};
    s.steep = 1.1; s.crackle = 0.3; s.exNoise = 0.7; s.airHz = 3200; s.plenum = 14; s.runnerLen = 0.6;
    s.inLevel = 0.2; s.mechLevel = 0.22; s.propeller = true; s.propGear = 0.5625; s.propBlades = 3; s.propLevel = 0.75;
    s.block = {{520, 1200, 2400}};
    s.pedalTime = 0.9;                            // a big lever, moved with care
});
