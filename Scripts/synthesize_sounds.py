#!/usr/bin/env python3
"""离线重建 MuciCat 两段原创拟声音效，仅用 Python 3 标准库。"""
import array
import math
from pathlib import Path
import random
import sys
import wave

DIR = Path(__file__).resolve().parents[1] / 'Resources'
RATE = 44100
TAU = 2 * math.pi


def glide(t, keys):
    """相邻控制点之间做 Hermite 插值，避免频率或增益跳变。"""
    for (a, x), (b, y) in zip(keys, keys[1:]):
        if t <= b:
            p = max(0, (t-a)/(b-a))
            return x + p*p*(3-2*p)*(y-x)
    return keys[-1][1]


class Resonance:
    """双极点共振器。频率与带宽均可按采样动态调节。"""
    def __init__(self):
        self.y1 = self.y2 = 0.0

    def __call__(self, x, hz, bw):
        r = math.exp(-math.pi * bw / RATE)
        theta = TAU * hz / RATE
        y = (1-r)*math.sin(theta)*x + 2*r*math.cos(theta)*self.y1 - r*r*self.y2
        self.y1, self.y2 = y, self.y1
        return y


def meow():
    # 鼻音起头，嘴渐张，再快速收成呜音。模拟声带闭合的非对称波形，
    # 给每个声带周期加入少量起伏，让牙音和气声穿过同一组声道共振峰。
    rng = random.Random(342)
    a, b, c, d = [Resonance() for _ in range(4)]
    p = pitch_noise = shimmer = 0.
    alternate = 1
    duration = .659
    for i in range(round(RATE * duration)):
        t = i / RATE
        t = t * .091/.155 if t < .155 else t - .064
        f = glide(t, [(0,365),(.042,435),(.089,503),(.145,599),(.20,588),
                      (.285,564),(.344,478),(.412,366),(.514,282),(.595,229)])
        f *= 1 + .014*math.sin(TAU*(14*t - 3*t*t)) + pitch_noise
        p += f/RATE
        if p >= 1:
            p -= 1
            alternate = -alternate
            pitch_noise = rng.uniform(-.016,.016)
            shimmer = rng.uniform(-.12,.12)
        env = glide(t, [(0,0),(.033,.27),(.073,.32),(.11,.66),(.168,1),(.25,.92),
                        (.335,.94),(.39,.92),(.468,.61),(.545,.15),(.595,0)])
        jaw = glide(t, [(0,.03),(.079,.03),(.107,.27),(.178,1),(.26,.92),
                        (.35,.57),(.418,.21),(.52,.03),(.595,0)])
        lip = glide(t, [(0,0),(.082,1),(.19,.82),(.31,.58),(.424,.09),(.56,0)])
        breath = rng.gauss(0, .067 + .09*(1-env))
        theta = TAU*p
        pulse = (1 - 2*p) * min(1,p/.04) * (1 + shimmer + .07*alternate) + .64*breath
        y = .15*pulse + a(pulse,438+806*jaw,322)*.98
        y += b(pulse,1210+1920*lip,472) * (.62 + 1.27*jaw)
        y += c(pulse,3260+1060*lip,619) * (.46 + 1.08*jaw)
        y += d(pulse,5840+420*jaw,1050) * (.14 + .37*jaw)
        yield env * math.tanh(1.57*y)


def purr():
    # 吸气和呼气两段喉振，约每秒 25 次。形似不规则的脉冲串，
    # 每次脉冲分别激发胸腔、口腔与气流噪声。
    rng = random.Random(257)
    chest, throat, mouth, air = [Resonance() for _ in range(4)]
    p = jitter = 0.
    strength = 1.
    for i in range(round(1.58*RATE)):
        t = i/RATE
        env = glide(t, [(0,0),(.13,.86),(.33,1),(.53,.93),(.69,.54),(.772,.22),
                        (.96,.91),(1.24,.82),(1.46,.52),(1.58,0)])
        exhale = glide(t, [(0,0),(.65,.08),(.89,1),(1.58,.87)])
        hz = 25.4 - 2.5*exhale + jitter + .88*math.sin(TAU*t*1.91)
        p += hz / RATE
        if p >= 1:
            p -= 1
            jitter = rng.uniform(-1.4,1.4)
            strength = rng.uniform(.74,1.18)
        burst = p * math.exp(-22*p) * 60
        secondary = math.exp(-((p-.32)/.135)**2)
        pressure = (.91*burst + .27*secondary) * strength
        noise = rng.gauss(0,.84) * (.23 + pressure)
        src = pressure + noise
        v = 1.3*chest(src,111 + 20*exhale,55)
        v += .60*throat(src,268 - 51*exhale,128)
        v += .35*mouth(noise,515 + 113*exhale,229)
        v += .095*air(noise,1590 - 375*exhale,915)
        yield env * math.tanh(v*1.28)


def write(name, voice, level):
    samples = list(voice)
    # 极短的室内反射，无循环或音频素材；消除直流并在两端淡出。
    tail = [0.] * round(.067*RATE)
    output = samples + tail
    for secs, gain in [(.0083,.092),(.0164,.074),(.0321,.048),(.055,.029)]:
        shift = round(RATE * secs)
        for i, sample in enumerate(samples):
            output[i+shift] += gain*sample
    dc = 0.
    for i, x in enumerate(output):
        dc += .0034*(x-dc)
        output[i] = (x-dc)*min(1,i/450,(len(output)-1-i)/450)
    peak = max(map(abs, output))
    pcm = array.array('h', [round(x/peak*level*32767) for x in output])
    rms = math.sqrt(sum((x/32768)**2 for x in pcm)/len(pcm))
    if sys.byteorder != 'little':
        pcm.byteswap()
    with wave.open(str(DIR / (name + '.wav')), 'wb') as wav:
        wav.setparams((1,2,RATE,len(pcm),'NONE','not compressed'))
        wav.writeframes(pcm.tobytes())
    print(f"{name}: {len(pcm)/RATE:.3f}s, {20*math.log10(rms):.1f} dBFS RMS, {20*math.log10(level):.1f} dBFS peak")


if __name__ == '__main__':
    DIR.mkdir(exist_ok=True)
    write('meow', meow(), .70)
    write('purr', purr(), .64)
