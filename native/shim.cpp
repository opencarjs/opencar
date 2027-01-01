// C API around firing-order (MIT, Copyright (c) 2026 Meenic) for use inside an AudioWorklet.
#define FIRING_ORDER_NO_APP
#include "firing-order/firing-order.cpp"

#define API(name) extern "C" __attribute__((export_name(#name)))

namespace {
constexpr int MAX_FRAMES = 1024;
float output[MAX_FRAMES * 2];
char  scratch[256];
EngineSpec draft;
std::unique_ptr<Engine> engine;
std::unique_ptr<Studio> studio;

const std::vector<EngineSpec>& models() { static const auto list = makeEngines(); return list; }

double* numberField(const std::string& key) {
    EngineSpec& s = draft;
#define F(n) if (key == #n) return &s.n;
    F(litres) F(boreStroke) F(compression) F(rodRatio) F(idle) F(redline) F(inertia) F(breath)
    F(evo) F(evc) F(ivo) F(ivc) F(walls) F(friction) F(burnVar) F(topVar) F(burnDur) F(headerDia)
    F(crossMix) F(steep) F(topRasp) F(exNoise) F(idleHiss) F(intakeHiss) F(turboHiss) F(idleEdge)
    F(airHz) F(stackSpacing) F(deep) F(puffs) F(chatter) F(runnerLen) F(plenum) F(ductLen) F(runnerLoss)
    F(boostBar) F(spool) F(whistle) F(bare) F(crackle) F(brakeCrackle) F(catalyst)
    F(exLevel) F(inLevel) F(mechLevel) F(dryClutch)
#undef F
    return nullptr;
}
}  // namespace

API(fo_scratch)     char* fo_scratch() { return scratch; }
API(fo_model_count) int fo_model_count() { return static_cast<int>(models().size()); }
API(fo_model_id)    const char* fo_model_id(int i) { return models()[i].id.c_str(); }
API(fo_model_name)  const char* fo_model_name(int i) { return models()[i].name.c_str(); }

// Crank degrees between two firings of the same cylinder. Mirrors `cycle` in Engine::build().
API(fo_model_cycle) int fo_model_cycle(int i) {
    const Kind kind = models()[i].kind;
    return kind == Kind::Rotary ? 1080 : kind == Kind::TwoStroke ? 360 : 720;
}

// Every string argument is read from fo_scratch().
API(fo_begin) int fo_begin() {
    for (const auto& m : models()) if (m.id == scratch) { draft = m; return 1; }
    return 0;
}
API(fo_get) double fo_get() { const double* f = numberField(scratch); return f ? *f : NAN; }
API(fo_set) int fo_set(double v) { double* f = numberField(scratch); if (f) *f = v; return f != nullptr; }
API(fo_set_induction) void fo_set_induction(int blown, int valve) {
    if (blown >= 0) draft.blown = static_cast<Blown>(blown);      // -1 keeps the model's own
    if (valve >= 0) draft.bov = static_cast<Valve>(valve);
}
API(fo_set_cross) void fo_set_cross(int after) { draft.crossAfter = after; }
API(fo_clear_cylinders) void fo_clear_cylinders() { draft.cyl.clear(); }
API(fo_add_cylinder) void fo_add_cylinder(double deg, int bank, double header) { draft.cyl.push_back({deg, bank, header, -1}); }
API(fo_clear_exhaust) void fo_clear_exhaust() { draft.exhaust.clear(); }
API(fo_add_exhaust) void fo_add_exhaust(double len, double dia, double loss, double gain) { draft.exhaust.push_back({len, dia, loss, gain}); }

API(fo_build) int fo_build(unsigned seed) {
    if (draft.cyl.empty() || draft.exhaust.empty() || draft.idle >= draft.redline) return 0;
    engine = std::make_unique<Engine>(draft, true, seed);
    studio = std::make_unique<Studio>();
    engine->warmStart();
    return static_cast<int>(draft.cyl.size());
}
API(fo_mix)     void fo_mix(int mic, double volume, double level) { studio->mic = mic; studio->volume = volume; studio->levelControl = level; }
API(fo_hold)    void fo_hold(double rpm, double gas, int cut, int on, double glide) { engine->hold(rpm, gas, cut != 0, on != 0, glide); }
API(fo_click)   void fo_click(double strength) { engine->click(strength); }
API(fo_misfire) void fo_misfire(int cylinder, int on) { if (cylinder >= 0 && cylinder < static_cast<int>(draft.cyl.size())) engine->setFiring(cylinder, !on); }
API(fo_render)  const float* fo_render(int frames) { studio->render(*engine, output, std::min(frames, MAX_FRAMES)); return output; }
