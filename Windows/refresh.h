#pragma once
// A display mode may report 0 or 1 for "use hardware default". In that
// case keep listening to the compositor; do not invent a 60 Hz ceiling.
struct RefreshMode {
 unsigned hz=0;
 void update(unsigned reported){hz=reported>1?reported:0;}
 // Preserve gesture fidelity on standard screens. High refresh panels need
 // extra samples because RAWINPUT and display vblanks are not phase locked.
 unsigned long long sampleRate() const {return hz>120?2ULL*hz:240ULL;}
 bool due(long long elapsed, long long frequency) const {
  return elapsed>=0 && static_cast<unsigned long long>(elapsed)>=(frequency+sampleRate()-1)/sampleRate();
 }
};
