import SwiftUI

// The 4 petals of the mark: plain ellipses, one per quadrant (viewBox 38×38, pivot at 19,19).

/// Set by the offline render modes so entrance animations show their settled state.
enum RenderMode {
    nonisolated(unsafe) static var snapshot = false
    /// Snapshot-only override: render entrances as if this many seconds since appear.
    nonisolated(unsafe) static var entranceAge: Double? = nil
}

let PLANNER_PETALS = [
    "M3.9896 3.9896C5.6298 2.3494 9.6504 3.7107 12.9698 7.0302C16.2893 10.3496 17.6506 14.3702 16.0104 16.0104C14.3702 17.6506 10.3496 16.2893 7.0302 12.9698C3.7107 9.6504 2.3494 5.6298 3.9896 3.9896Z",
    "M34.0104 3.9896C35.6506 5.6298 34.2893 9.6504 30.9698 12.9698C27.6504 16.2893 23.6298 17.6506 21.9896 16.0104C20.3494 14.3702 21.7107 10.3496 25.0302 7.0302C28.3496 3.7107 32.3702 2.3494 34.0104 3.9896Z",
    "M34.0104 34.0104C32.3702 35.6506 28.3496 34.2893 25.0302 30.9698C21.7107 27.6504 20.3494 23.6298 21.9896 21.9896C23.6298 20.3494 27.6504 21.7107 30.9698 25.0302C34.2893 28.3496 35.6506 32.3702 34.0104 34.0104Z",
    "M3.9896 34.0104C2.3494 32.3702 3.7107 28.3496 7.0302 25.0302C10.3496 21.7107 14.3702 20.3494 16.0104 21.9896C17.6506 23.6298 16.2893 27.6504 12.9698 30.9698C9.6504 34.2893 5.6298 35.6506 3.9896 34.0104Z",
]

/// Minimal absolute-command SVG path shape (M / C / L / Z — all these paths need).
struct SVGPath: Shape {
    let d: String
    let viewBox: CGFloat

    func path(in rect: CGRect) -> Path {
        var p = Path()
        var cmd: Character = " "
        var nums: [CGFloat] = []
        var numStr = ""

        func flushNum() {
            if let v = Double(numStr) { nums.append(CGFloat(v)) }
            numStr = ""
        }
        func consume() {
            switch cmd {
            case "M" where nums.count >= 2:
                p.move(to: CGPoint(x: nums[0], y: nums[1])); nums.removeFirst(2)
            case "L" where nums.count >= 2:
                p.addLine(to: CGPoint(x: nums[0], y: nums[1])); nums.removeFirst(2)
            case "C" where nums.count >= 6:
                p.addCurve(to: CGPoint(x: nums[4], y: nums[5]),
                           control1: CGPoint(x: nums[0], y: nums[1]),
                           control2: CGPoint(x: nums[2], y: nums[3]))
                nums.removeFirst(6)
            default: break
            }
        }

        for ch in d {
            if ch.isLetter {
                flushNum(); consume()
                if ch == "Z" { p.closeSubpath() }
                cmd = ch; nums = []
            } else if ch == " " || ch == "," {
                flushNum(); consume()
            } else {
                numStr.append(ch)
            }
        }
        flushNum(); consume()

        let s = min(rect.width, rect.height) / viewBox
        return p.applying(CGAffineTransform(scaleX: s, y: s)
            .concatenating(CGAffineTransform(translationX: rect.minX, y: rect.minY)))
    }
}

func smoothstep(_ x: Double, _ a: Double, _ b: Double) -> Double {
    let u = min(1, max(0, (x - a) / (b - a)))
    return u * u * (3 - 2 * u)
}

/// One Planner petal, re-centered on its own centroid so it can orbit and
/// spin around itself (the raw paths sit in the logo's corner coordinates).
struct OrbitPetal: View {
    let i: Int
    var spin: Double

    static let centers: [(CGFloat, CGFloat)] = [(10.2, 8.4), (28.7, 8.4), (29.3, 28.3), (9.8, 28.0)]

    var body: some View {
        let s: CGFloat = 60.0 / 38.0
        let c = Self.centers[i]
        SVGPath(d: PLANNER_PETALS[i], viewBox: 38)
            .fill(LinearGradient(
                colors: [Color(red: 1.0, green: 0.48, blue: 0.16),
                         Color(red: 1.0, green: 0.36, blue: 0.0)],
                startPoint: .topLeading, endPoint: .bottomTrailing))
            .frame(width: 60, height: 60)
            .offset(x: (19 - c.0) * s, y: (19 - c.1) * s)
            .rotationEffect(.degrees(spin))
    }
}

// MARK: - True petal → ring-arc morphing

/// Samples a petal's outline into evenly-many points (38-viewBox space, centered on 19,19).
func samplePetal(_ d: String, samples: Int) -> [CGPoint] {
    // Parse into segments first (M/L/C absolute — same grammar as SVGPath)
    var pts: [CGPoint] = []
    var cmd: Character = " "
    var nums: [CGFloat] = []
    var numStr = ""
    var cur = CGPoint.zero

    func emitCubic(_ c1: CGPoint, _ c2: CGPoint, _ to: CGPoint) {
        let k = 10
        for s in 1...k {
            let u = CGFloat(s) / CGFloat(k)
            let v = 1 - u
            let x = v*v*v*cur.x + 3*v*v*u*c1.x + 3*v*u*u*c2.x + u*u*u*to.x
            let y = v*v*v*cur.y + 3*v*v*u*c1.y + 3*v*u*u*c2.y + u*u*u*to.y
            pts.append(CGPoint(x: x, y: y))
        }
        cur = to
    }
    func flushNum() { if let v = Double(numStr) { nums.append(CGFloat(v)) }; numStr = "" }
    func consume() {
        switch cmd {
        case "M" where nums.count >= 2:
            cur = CGPoint(x: nums[0], y: nums[1]); pts.append(cur); nums.removeFirst(2)
        case "L" where nums.count >= 2:
            cur = CGPoint(x: nums[0], y: nums[1]); pts.append(cur); nums.removeFirst(2)
        case "C" where nums.count >= 6:
            emitCubic(CGPoint(x: nums[0], y: nums[1]), CGPoint(x: nums[2], y: nums[3]),
                      CGPoint(x: nums[4], y: nums[5]))
            nums.removeFirst(6)
        default: break
        }
    }
    for ch in d {
        if ch.isLetter { flushNum(); consume(); cmd = ch; nums = [] }
        else if ch == " " || ch == "," { flushNum(); consume() }
        else { numStr.append(ch) }
    }
    flushNum(); consume()

    // Resample to exactly `samples` points by arc length
    var lengths: [CGFloat] = [0]
    for i in 1..<pts.count {
        lengths.append(lengths[i-1] + hypot(pts[i].x - pts[i-1].x, pts[i].y - pts[i-1].y))
    }
    let total = lengths.last ?? 1
    var out: [CGPoint] = []
    var j = 0
    for s in 0..<samples {
        let target = total * CGFloat(s) / CGFloat(samples)
        while j < pts.count - 2 && lengths[j+1] < target { j += 1 }
        let seg = max(lengths[j+1] - lengths[j], 0.0001)
        let u = (target - lengths[j]) / seg
        out.append(CGPoint(x: pts[j].x + (pts[j+1].x - pts[j].x) * u,
                           y: pts[j].y + (pts[j+1].y - pts[j].y) * u))
    }
    return out.map { CGPoint(x: $0.x - 19, y: $0.y - 19) } // center on the mark's pivot
}

/// One petal that literally BENDS into a quarter-arc of the ring.
/// morph: 0 = petal, 1 = 90° annular arc segment (r 70.5–83.5 at unit scale 1 = pt).
struct MorphPetalShape: Shape {
    let i: Int
    var morph: Double

    static let samples = 72
    static let petalPts: [[CGPoint]] = PLANNER_PETALS.map { samplePetal($0, samples: samples) }
    // Target arc centre angles per petal (screen coords, y down), from the mark's corners
    static let arcCenter: [Double] = [225, 315, 45, 135].map { $0 * .pi / 180 }

    var animatableData: Double {
        get { morph }
        set { morph = newValue }
    }

    func path(in rect: CGRect) -> Path {
        let c = CGPoint(x: rect.midX, y: rect.midY)
        let scale = min(rect.width, rect.height) / 190.0 // petal space → view space
        let src = Self.petalPts[i]
        let n = Self.samples
        let a0 = Self.arcCenter[i] - .pi / 4 + 0.03
        let a1 = Self.arcCenter[i] + .pi / 4 - 0.03
        let rOut: CGFloat = 83.5, rIn: CGFloat = 70.5

        // Target outline: outer arc forward, inner arc back — same point count
        var dst: [CGPoint] = []
        let half = n / 2
        for k in 0..<half {
            let a = a0 + (a1 - a0) * Double(k) / Double(half - 1)
            dst.append(CGPoint(x: cos(a) * rOut, y: sin(a) * rOut))
        }
        for k in 0..<(n - half) {
            let a = a1 - (a1 - a0) * Double(k) / Double(n - half - 1)
            dst.append(CGPoint(x: cos(a) * rIn, y: sin(a) * rIn))
        }

        // Rotate src start index so start aligns with the target's start direction
        var best = 0
        var bestD = CGFloat.greatestFiniteMagnitude
        let srcScale: CGFloat = 156.0 / 38.0 // mark rendered at 156 in a 190 space
        for k in 0..<n {
            let p = CGPoint(x: src[k].x * srcScale, y: src[k].y * srcScale)
            let d = hypot(p.x - dst[0].x, p.y - dst[0].y)
            if d < bestD { bestD = d; best = k }
        }

        var path = Path()
        let m = CGFloat(min(1, max(0, morph)))
        for k in 0..<n {
            let sp = src[(k + best) % n]
            let s = CGPoint(x: sp.x * srcScale, y: sp.y * srcScale)
            let dpt = dst[k]
            let x = c.x + (s.x + (dpt.x - s.x) * m) * scale
            let y = c.y + (s.y + (dpt.y - s.y) * m) * scale
            if k == 0 { path.move(to: CGPoint(x: x, y: y)) } else { path.addLine(to: CGPoint(x: x, y: y)) }
        }
        path.closeSubpath()
        return path
    }
}

func easeOutBack(_ x: Double) -> Double {
    let c1 = 1.70158, c3 = c1 + 1
    let t = x - 1
    return 1 + c3 * t * t * t + c1 * t * t
}

func easeOutQuint(_ x: Double) -> Double { 1 - pow(1 - x, 5) }

/// The Planner mark with the home-screen assembly animation:
/// petals scale 0→1 staggered (easeOutBack overshoot) while the whole
/// mark spins one turn (easeOutQuint) — then breathes and occasionally
/// does a flourish spin. `et` = seconds since the view appeared.
struct PetalLogoView: View {
    var t: Double
    var et: Double
    var size: CGFloat
    var extraSpin: Double = 0 // additional rotation, degrees (entrance wind-up)
    var colors: [Color] = [Color(red: 1.0, green: 0.48, blue: 0.16),
                           Color(red: 1.0, green: 0.36, blue: 0.0)] // #FF5C00 family

    private let stagger = 0.2
    private let scaleDur = 0.5
    private let spinDur = 1.3

    var body: some View {
        // Entrance spin + occasional idle flourish (360° ≡ 0°, so the jump is invisible)
        let entranceSpin = 360 * easeOutQuint(min(1, max(0, et / spinDur)))
        let flourish = 360 * easeOutQuint(min(1, max(0, ((t + 3).truncatingRemainder(dividingBy: 13)) / 1.6)))

        ZStack {
            ForEach(0..<4, id: \.self) { i in
                let enter = easeOutBack(min(1, max(0, (et - Double(i) * stagger) / scaleDur)))
                let breathe = 1 + 0.03 * sin(t * 2.1 + Double(i) * 1.6)
                SVGPath(d: PLANNER_PETALS[i], viewBox: 38)
                    .fill(LinearGradient(colors: colors,
                                         startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: size, height: size)
                    .scaleEffect(enter * breathe) // anchored at frame center == viewBox center
            }
        }
        .rotationEffect(.degrees(entranceSpin + flourish + extraSpin))
    }
}
