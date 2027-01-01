add("4-Rotor Wankel", "2.6 L peripheral port, 9500 rpm Le Mans scream", [](EngineSpec& s) {
    s.reductionStart = true; s.startFlare = 0.5; s.coldTurns = 0.6; s.startLoud = 3.6;
    s.kind = Kind::Rotary;
    // Four rotors, 90 degrees apart; each rotor's three faces share one exhaust port.
    static constexpr double hdrLen[4] = {0.58, 0.61, 0.60, 0.59};
    for (int r = 0; r < 4; ++r) for (int f = 0; f < 3; ++f)
        s.cyl.push_back({r * 90.0 + f * 360.0, 0, hdrLen[r], r});
    std::sort(s.cyl.begin(), s.cyl.end(), [](const CylSpec& a, const CylSpec& b) { return a.header < b.header; });
    s.litres = 2.6; s.compression = 10.0; s.idle = 1400; s.redline = 9500; s.inertia = 0.14; s.breath = 1.25;
    s.evo = 110; s.evc = 382; s.ivo = 336; s.ivc = 594; s.burnVar = 0.05; s.burnDur = 58;
    s.headerDia = 0.048;
    s.exhaust = {{1.5, 0.075, 13000, 0.99}, {0.25, 0.105, 8000, 0.97}, {0.25, 0.075, 13000, 0.99}};
    s.steep = 1.35; s.crackle = 0.85; s.exNoise = 1.3;
    s.runnerLen = 0.24; s.plenum = 4.0; s.ductLen = 0.35;
    s.inLevel = 0.55; s.mechLevel = 0.10; s.gearWhine = 0.25;
    s.mass = 850; s.vmax = 340; s.gears = 5; s.spread = 3.6; s.shiftTime = 0.09;
    s.grip = 1.35; s.pedalTime = 0.12;
});
