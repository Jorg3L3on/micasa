"use client"

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
} from "react"

import { cn } from "@/lib/utils"

export interface AnimatedGridPatternProps extends ComponentPropsWithoutRef<"svg"> {
  width?: number
  height?: number
  x?: number
  y?: number
  strokeDasharray?: number
  numSquares?: number
  maxOpacity?: number
  /** Seconds each square takes to fade in. */
  duration?: number
  /** Fade the squares in once, one after another. Off: they are drawn at rest. */
  entrance?: boolean
}

/** Fractional part, for the evenly spread sequences below. */
const fract = (n: number) => n % 1

/** Still opacity of a square: the set covers the range the fade goes through. */
const restOpacity = (index: number, maxOpacity: number) =>
  maxOpacity * (0.1 + 0.75 * fract(index * 0.618))

/**
 * Grid lines with a few filled squares. Nothing runs once the entrance ends, so
 * the page is idle while the user reads: do not make the squares loop.
 */
export function AnimatedGridPattern({
  width = 40,
  height = 40,
  x = -1,
  y = -1,
  strokeDasharray = 0,
  numSquares = 50,
  className,
  maxOpacity = 0.5,
  duration = 1.5,
  entrance = true,
  ...props
}: AnimatedGridPatternProps) {
  const id = useId()
  const containerRef = useRef<SVGSVGElement | null>(null)
  // Null until measured in the browser, so the server never draws squares.
  const [area, setArea] = useState<{
    width: number
    height: number
    seed: number
  } | null>(null)

  useEffect(() => {
    const element = containerRef.current
    if (!element) return

    const resizeObserver = new ResizeObserver(([entry]) => {
      const next = entry.contentRect
      if (!next.width || !next.height) return
      const seed = Math.random()
      // The seed stays, so a resize moves the squares without a new entrance.
      setArea((current) => ({
        width: next.width,
        height: next.height,
        seed: current?.seed ?? seed,
      }))
    })

    resizeObserver.observe(element)
    return () => resizeObserver.disconnect()
  }, [])

  return (
    <svg
      ref={containerRef}
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 h-full w-full fill-muted-foreground/30 stroke-muted-foreground/30",
        className
      )}
      {...props}
    >
      <defs>
        <pattern
          id={id}
          width={width}
          height={height}
          patternUnits="userSpaceOnUse"
          x={x}
          y={y}
        >
          <path
            d={`M.5 ${height}V.5H${width}`}
            fill="none"
            strokeDasharray={strokeDasharray}
          />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
      <svg x={x} y={y} className="overflow-visible">
        {area
          ? Array.from({ length: numSquares }, (_, index) => {
              const column = fract(area.seed + index * 0.7549)
              const row = fract(area.seed * 7 + index * 0.5698)
              return (
                <rect
                  key={index}
                  className={entrance ? "animate-grid-square-in" : undefined}
                  style={{
                    opacity: restOpacity(index, maxOpacity),
                    ...(entrance && {
                      animationDuration: `${duration}s`,
                      animationDelay: `${(index * 0.1).toFixed(1)}s`,
                    }),
                  }}
                  width={width - 1}
                  height={height - 1}
                  x={Math.floor((column * area.width) / width) * width + 1}
                  y={Math.floor((row * area.height) / height) * height + 1}
                  fill="currentColor"
                  strokeWidth="0"
                />
              )
            })
          : null}
      </svg>
    </svg>
  )
}
