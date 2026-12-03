import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import type { CompanionMood } from '../types';

interface BabyLionAvatarProps {
  mood: CompanionMood;
  size?: 'sm' | 'lg';
}

const MOOD_ACCENTS: Record<CompanionMood, string> = {
  idle: '#F59E0B',
  listening: '#EF4444',
  thinking: '#F59E0B',
  checking_link: '#0284C7',
  scouting: '#059669',
  creating: '#D97706',
  celebrating: '#16A34A',
  error: '#DC2626',
};

export function BabyLionAvatar({ mood, size = 'lg' }: BabyLionAvatarProps) {
  const [isBlinking, setIsBlinking] = useState(false);

  useEffect(() => {
    let timeoutId: number;
    const scheduleBlink = () => {
      const nextDelay = 2500 + Math.random() * 2700;
      timeoutId = window.setTimeout(() => {
        setIsBlinking(true);
        window.setTimeout(() => {
          setIsBlinking(false);
          scheduleBlink();
        }, 135);
      }, nextDelay);
    };
    scheduleBlink();
    return () => window.clearTimeout(timeoutId);
  }, []);

  const isWorking =
    mood === 'thinking' || mood === 'checking_link' || mood === 'scouting' || mood === 'creating';
  const isListening = mood === 'listening';
  const isHappy = mood === 'celebrating';
  const isError = mood === 'error';
  const accent = MOOD_ACCENTS[mood];

  return (
    <svg
      viewBox="0 0 180 180"
      className={size === 'sm' ? 'w-10 h-10 select-none' : 'w-full h-full select-none'}
      role="img"
      aria-label={`Baby lion companion ${isListening ? 'listening to your voice' : isWorking ? 'typing on PC with headphones' : 'ready'}`}
    >
      <defs>
        <radialGradient id="museBackdrop" cx="50%" cy="42%" r="60%">
          <stop offset="0%" stopColor="#FFFDF7" />
          <stop offset="100%" stopColor="#F5EFE4" />
        </radialGradient>
        <radialGradient id="pcGlowLight" cx="50%" cy="76%" r="48%">
          <stop offset="0%" stopColor={accent} stopOpacity={isWorking ? '0.28' : '0.06'} />
          <stop offset="100%" stopColor={accent} stopOpacity="0" />
        </radialGradient>
        <linearGradient id="cubMane" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#D97706" />
          <stop offset="100%" stopColor="#9A3412" />
        </linearGradient>
        <linearGradient id="cubFur" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="50%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
        <linearGradient id="pcShell" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#374151" />
          <stop offset="100%" stopColor="#111827" />
        </linearGradient>
      </defs>

      {/* Soft warm alabaster portrait background */}
      <rect width="180" height="180" fill="url(#museBackdrop)" />
      <ellipse cx="90" cy="128" rx="74" ry="44" fill="url(#pcGlowLight)" />

      {/* Cute wagging lion cub tail */}
      <motion.g
        animate={{
          rotate: isWorking ? [-6, 10, -6] : isHappy ? [-14, 15, -14] : [-4, 6, -4],
        }}
        transition={{
          duration: isHappy ? 0.55 : isWorking ? 1.0 : 2.8,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
        style={{ originX: '126px', originY: '126px' }}
      >
        <path
          d="M124 126 Q150 120 154 99"
          fill="none"
          stroke="#F59E0B"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <path
          d="M151 99 C150 90, 161 88, 161 97 C161 103, 153 104, 151 99 Z"
          fill="#B45309"
        />
      </motion.g>

      {/* Main Baby Lion Cub */}
      <motion.g
        animate={{
          y: isHappy ? [0, -6, 0] : isWorking ? [0, -2.2, 0] : isListening ? [0, -3, 0] : [0, -2, 0],
          rotate: isListening ? [-4, 4, -4] : isWorking ? [-1.4, 1.4, -1.4] : isError ? [-2, 2, -2] : 0,
        }}
        transition={{
          duration: isHappy ? 0.6 : isListening ? 1.1 : isWorking ? 0.85 : 3.2,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
        style={{ originX: '90px', originY: '92px' }}
      >
        {/* Soft Rounded Cub Body */}
        <path
          d="M52 150 C52 112, 67 100, 90 100 C113 100, 128 112, 128 150 Z"
          fill="url(#cubFur)"
          stroke="#451A03"
          strokeWidth="2.1"
        />
        <ellipse cx="90" cy="126" rx="18" ry="15" fill="#FEF3C7" opacity="0.92" />

        {/* Fluffy Baby Lion Mane */}
        <g fill="url(#cubMane)" stroke="#451A03" strokeWidth="2" strokeLinejoin="round">
          <circle cx="90" cy="40" r="14" />
          <circle cx="71" cy="44" r="13.5" />
          <circle cx="109" cy="44" r="13.5" />
          <circle cx="56" cy="58" r="13.5" />
          <circle cx="124" cy="58" r="13.5" />
          <circle cx="52" cy="76" r="13.5" />
          <circle cx="128" cy="76" r="13.5" />
          <circle cx="60" cy="92" r="13" />
          <circle cx="120" cy="92" r="13" />
          <circle cx="76" cy="100" r="12.5" />
          <circle cx="104" cy="100" r="12.5" />
          <circle cx="90" cy="102" r="12.5" />
        </g>

        {/* Rounded Lion Ears */}
        <circle cx="62" cy="46" r="10.5" fill="#FBBF24" stroke="#451A03" strokeWidth="2" />
        <circle cx="62" cy="46" r="5.4" fill="#FEF3C7" />
        <circle cx="118" cy="46" r="10.5" fill="#FBBF24" stroke="#451A03" strokeWidth="2" />
        <circle cx="118" cy="46" r="5.4" fill="#FEF3C7" />

        {/* Sleek Over-Ear Studio Headphones Band */}
        <path
          d="M46 68 C46 25, 134 25, 134 68"
          fill="none"
          stroke="#1F2937"
          strokeWidth="6.5"
          strokeLinecap="round"
        />
        <path
          d="M51 62 C53 30, 127 30, 129 62"
          fill="none"
          stroke={isWorking ? accent : '#9CA3AF'}
          strokeWidth="1.8"
          strokeLinecap="round"
          opacity="0.9"
        />

        {/* Baby Lion Face */}
        <ellipse
          cx="90"
          cy="72"
          rx="32"
          ry="28"
          fill="url(#cubFur)"
          stroke="#451A03"
          strokeWidth="2.1"
        />

        {/* Cute Forehead Tuft */}
        <path
          d="M84 46 Q90 39 94 47 Q98 42 99 49"
          fill="none"
          stroke="#B45309"
          strokeWidth="2.1"
          strokeLinecap="round"
        />

        {/* Rosy Cheeks */}
        <ellipse cx="67" cy="78" rx="5.5" ry="3.2" fill="#FB7185" opacity={isError ? '0.18' : '0.42'} />
        <ellipse cx="113" cy="78" rx="5.5" ry="3.2" fill="#FB7185" opacity={isError ? '0.18' : '0.42'} />

        {/* Soft Cream Muzzle */}
        <ellipse cx="84" cy="83" rx="8.5" ry="6.4" fill="#FFFBEB" />
        <ellipse cx="96" cy="83" rx="8.5" ry="6.4" fill="#FFFBEB" />

        {/* Expressive Eyes */}
        {isHappy ? (
          <g stroke="#291507" strokeWidth="2.8" strokeLinecap="round" fill="none">
            <path d="M71 68 Q76 62 81 68" />
            <path d="M99 68 Q104 62 109 68" />
          </g>
        ) : isError ? (
          <g stroke="#291507" strokeWidth="2.4" strokeLinecap="round" fill="none">
            <path d="M72 65 L80 71 M80 65 L72 71" />
            <path d="M100 65 L108 71 M108 65 L100 71" />
          </g>
        ) : isBlinking ? (
          <g stroke="#291507" strokeWidth="2.6" strokeLinecap="round">
            <line x1="71" y1="68" x2="81" y2="68" />
            <line x1="99" y1="68" x2="109" y2="68" />
          </g>
        ) : (
          <motion.g
            animate={{
              x: isWorking ? [-2.2, 2.2, -1.5, 2.2, -2.2] : 0,
              y: isWorking ? 1.8 : 0,
            }}
            transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
          >
            <circle cx="76" cy="68" r="5.5" fill="#1C1008" />
            <circle cx="77.8" cy="66" r="2" fill="#FFFFFF" />
            <circle cx="104" cy="68" r="5.5" fill="#1C1008" />
            <circle cx="105.8" cy="66" r="2" fill="#FFFFFF" />
          </motion.g>
        )}

        {/* Cute Heart Nose */}
        <path
          d="M85.5 76.5 Q90 74.5 94.5 76.5 Q94 81 90 82.5 Q86 81 85.5 76.5 Z"
          fill="#451A03"
        />

        {/* Cute Mouth */}
        {isError ? (
          <path
            d="M85 88 Q90 84 95 88"
            fill="none"
            stroke="#451A03"
            strokeWidth="2"
            strokeLinecap="round"
          />
        ) : isHappy ? (
          <path
            d="M83 84 Q90 93 97 84"
            fill="#F43F5E"
            stroke="#451A03"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        ) : (
          <path
            d="M84 84.5 Q87 88 90 84.5 Q93 88 96 84.5"
            fill="none"
            stroke="#451A03"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Over-Ear Headphone Earcups */}
        <g>
          <rect x="41" y="57" width="13" height="25" rx="6.5" fill="#111827" stroke="#374151" strokeWidth="1.6" />
          <rect x="43.5" y="62" width="4" height="15" rx="2" fill={isWorking ? accent : '#D1D5DB'} />
          <rect x="126" y="57" width="13" height="25" rx="6.5" fill="#111827" stroke="#374151" strokeWidth="1.6" />
          <rect x="132.5" y="62" width="4" height="15" rx="2" fill={isWorking ? accent : '#D1D5DB'} />
        </g>

        {/* Subtle rhythmic sound ripples when working or listening */}
        {(isWorking || isListening) && (
          <g stroke={accent} strokeWidth={isListening ? '2.2' : '1.6'} strokeLinecap="round" fill="none">
            <motion.path
              d="M34 64 Q30 69 34 74"
              animate={{ opacity: [0.25, 1, 0.25], x: [0, -2.5, 0] }}
              transition={{ duration: isListening ? 0.65 : 0.9, repeat: Infinity }}
            />
            <motion.path
              d="M146 64 Q150 69 146 74"
              animate={{ opacity: [0.25, 1, 0.25], x: [0, 2.5, 0] }}
              transition={{ duration: isListening ? 0.65 : 0.9, delay: 0.25, repeat: Infinity }}
            />
            {isListening && (
              <>
                <motion.path
                  d="M27 59 Q21 69 27 79"
                  animate={{ opacity: [0.15, 0.85, 0.15], x: [0, -3, 0] }}
                  transition={{ duration: 0.65, delay: 0.15, repeat: Infinity }}
                />
                <motion.path
                  d="M153 59 Q159 69 153 79"
                  animate={{ opacity: [0.15, 0.85, 0.15], x: [0, 3, 0] }}
                  transition={{ duration: 0.65, delay: 0.35, repeat: Infinity }}
                />
              </>
            )}
          </g>
        )}
      </motion.g>

      {/* WORKING STATE: Miniature PC in front of Leo + BOTH paws rapidly typing! */}
      {isWorking && (
        <g>
          {/* Typing Paws alternating fast */}
          <motion.ellipse
            cx="66"
            cy="134"
            rx="10"
            ry="7.5"
            fill="#FBBF24"
            stroke="#451A03"
            strokeWidth="2"
            animate={{ y: [0, -6, 0, -2, 0] }}
            transition={{ duration: 0.32, repeat: Infinity, ease: 'easeInOut' }}
          />
          <motion.ellipse
            cx="114"
            cy="134"
            rx="10"
            ry="7.5"
            fill="#FBBF24"
            stroke="#451A03"
            strokeWidth="2"
            animate={{ y: [-6, 0, -5, 0, -6] }}
            transition={{ duration: 0.32, repeat: Infinity, ease: 'easeInOut' }}
          />

          {/* Tiny keystroke sparks */}
          <motion.circle
            cx="54"
            cy="115"
            r="2.2"
            fill={accent}
            animate={{ y: [0, -10], opacity: [0.95, 0] }}
            transition={{ duration: 0.65, repeat: Infinity }}
          />
          <motion.circle
            cx="126"
            cy="113"
            r="2.2"
            fill={accent}
            animate={{ y: [0, -11], opacity: [0.9, 0] }}
            transition={{ duration: 0.72, delay: 0.28, repeat: Infinity }}
          />

          {/* Desk Surface */}
          <rect x="10" y="152" width="160" height="18" rx="4" fill="#E5E7EB" />

          {/* Sleek Laptop / PC right in front of Leo */}
          <path d="M44 152 L136 152 L142 157 L38 157 Z" fill="#6B7280" />
          <motion.g
            animate={{ y: [0, -0.7, 0] }}
            transition={{ duration: 0.4, repeat: Infinity }}
          >
            <rect
              x="48"
              y="110"
              width="84"
              height="43"
              rx="7"
              fill="url(#pcShell)"
              stroke={accent}
              strokeWidth="1.8"
            />
            <circle cx="90" cy="131" r="6" fill={accent} />
            <motion.circle
              cx="90"
              cy="131"
              r="11"
              fill="none"
              stroke={accent}
              strokeWidth="1.2"
              animate={{ scale: [0.85, 1.35], opacity: [0.7, 0] }}
              transition={{ duration: 1.2, repeat: Infinity }}
              style={{ originX: '90px', originY: '131px' }}
            />
          </motion.g>
        </g>
      )}

      {/* CELEBRATING STATE: Happy raised paws */}
      {isHappy && (
        <g>
          <motion.ellipse
            cx="50"
            cy="116"
            rx="10"
            ry="8"
            fill="#FBBF24"
            stroke="#451A03"
            strokeWidth="2"
            animate={{ y: [0, -6, 0] }}
            transition={{ duration: 0.55, repeat: Infinity }}
          />
          <motion.ellipse
            cx="130"
            cy="116"
            rx="10"
            ry="8"
            fill="#FBBF24"
            stroke="#451A03"
            strokeWidth="2"
            animate={{ y: [0, -6, 0] }}
            transition={{ duration: 0.55, repeat: Infinity }}
          />
          <motion.path
            d="M28 42 L30.5 35 L33 42 L40 44.5 L33 47 L30.5 54 L28 47 L21 44.5 Z"
            fill="#F59E0B"
            animate={{ scale: [0.7, 1.15, 0.7], opacity: [0.5, 1, 0.5] }}
            transition={{ duration: 0.8, repeat: Infinity }}
            style={{ originX: '30.5px', originY: '44.5px' }}
          />
          <motion.path
            d="M148 38 L150 32 L152 38 L158 40 L152 42 L150 48 L148 42 L142 40 Z"
            fill="#16A34A"
            animate={{ scale: [0.7, 1.15, 0.7], opacity: [0.5, 1, 0.5] }}
            transition={{ duration: 0.8, delay: 0.25, repeat: Infinity }}
            style={{ originX: '150px', originY: '40px' }}
          />
        </g>
      )}

      {/* IDLE / ERROR STATE: Relaxed cozy paws */}
      {!isWorking && !isHappy && (
        <g>
          <ellipse cx="64" cy="144" rx="11" ry="8" fill="#FBBF24" stroke="#451A03" strokeWidth="2" />
          <ellipse cx="116" cy="144" rx="11" ry="8" fill="#FBBF24" stroke="#451A03" strokeWidth="2" />
        </g>
      )}
    </svg>
  );
}
