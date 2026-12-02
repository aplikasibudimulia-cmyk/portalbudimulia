import { useThemeMode } from './ThemeModeToggle'

export default function BrandLoadingScreen({ message = 'Memuat portal...' }) {
  const { isDark } = useThemeMode()

  return (
    <div
      className="fixed inset-0 z-[90] min-h-screen overflow-hidden flex flex-col items-center justify-center select-none"
      style={{
        backgroundColor: isDark ? '#1A1A2E' : '#0F3460',
        color: '#F9F7F7',
      }}
    >
      {/* Flat Matte Midnight Elegance Geometric Shapes (Zero Gloss) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute rounded-full ebm-splash-float"
        style={{
          width: '34vw',
          height: '34vw',
          maxWidth: 240,
          maxHeight: 240,
          top: '-12vw',
          left: '-10vw',
          backgroundColor: '#16213E',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute rounded-full ebm-splash-float-rev"
        style={{
          width: '58vw',
          height: '58vw',
          maxWidth: 380,
          maxHeight: 380,
          top: '-22vw',
          right: '-18vw',
          backgroundColor: isDark ? '#0F3460' : '#1A1A2E',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute rounded-full ebm-splash-float"
        style={{
          width: '84vw',
          height: '84vw',
          maxWidth: 520,
          maxHeight: 520,
          bottom: '-36vw',
          left: '-24vw',
          backgroundColor: '#16213E',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute rounded-full ebm-splash-float-rev"
        style={{
          width: '54vw',
          height: '54vw',
          maxWidth: 340,
          maxHeight: 340,
          bottom: '-20vw',
          right: '-16vw',
          backgroundColor: '#E94560',
        }}
      />

      {/* Center Brand Focal Point (100% Flat Matte, Zero Shadow/Gloss) */}
      <div className="relative z-10 flex flex-col items-center">
        <div
          className="w-[82px] h-[82px] rounded-full flex items-center justify-center"
          style={{ backgroundColor: '#F9F7F7' }}
        >
          <img
            src="/logo.png?v=1784818000"
            alt="eBudiMulia"
            className="w-[60px] h-[60px] object-contain"
          />
        </div>

        <h1 className="font-cirrus-display mt-3.5 text-[27px] font-extrabold tracking-tight text-[#F9F7F7]">
          eBudiMulia
        </h1>

        {/* Flat Midnight Elegance Accent Bar */}
        <div className="mt-1.5 flex items-center gap-1.5">
          <span className="h-1 w-6 rounded-full" style={{ backgroundColor: '#E94560' }} />
          <span className="h-1 w-3.5 rounded-full" style={{ backgroundColor: '#F9F7F7' }} />
          <span className="h-1 w-2.5 rounded-full" style={{ backgroundColor: '#16213E' }} />
        </div>

        {/* Flat Animated Progress Bar */}
        <div className="mt-5 w-28 h-[3.5px] rounded-full bg-white/20 overflow-hidden relative">
          <div
            className="ebm-splash-bar h-full w-[40%] rounded-full absolute top-0"
            style={{ backgroundColor: '#E94560' }}
          />
        </div>

        {message && (
          <p className="mt-3 text-xs font-semibold text-[#F9F7F7]/80 tracking-wide">
            {message}
          </p>
        )}
      </div>

      {/* Flat Plain Footer Text */}
      <div
        className="absolute z-10 text-[11px] font-bold tracking-wide text-[#F9F7F7]"
        style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 22px)' }}
      >
        SMP Budi Mulia Jakarta &bull; Cerdas Berkualitas!
      </div>
    </div>
  )
}
