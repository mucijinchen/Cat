import AppKit


// The game engine retains the rig, timing and input. Only its two
// small, transparent sprites cross this boundary. Neither is a screen image.
final class PlaygroundSprites: NSView {
    // A tightly cropped sprite can move outside the area invalidated by
    // the previous transaction. Give the compositor transparent pixels to
    // either side of fast movement. Do not scale or filter the original.
    struct Margin {
        private var last: CGPoint?
        private var x=0, y=0
        private var timeX=0, timeY=0
        private static func extent(_ delta:CGFloat, _ scale:CGFloat,
                                   _ size:inout Int, _ hold:inout Int) {
            // Device pixels, quantized so a small speed fluctuation does
            // not resize the backing store. Retain coverage across a turn.
            let reach=min(160, max(24, abs(delta)*4))
            let pixels=Int(ceil(reach*min(4,scale)/32))*32
            if pixels>=size || hold==0 { size=pixels; hold=8 }
            else { hold-=1 }
        }
        mutating func advance(_ position:CGPoint, _ scale:CGFloat) -> (Int,Int) {
            let previous=last ?? position
            last=position
            Self.extent(position.x-previous.x,scale,&x,&timeX)
            Self.extent(position.y-previous.y,scale,&y,&timeY)
            return (x,y)
        }
    }
    private var petMargin=Margin(), ballMargin=Margin()
    // Desktop canvases already resolve edges at native density.
    var resolvedCanvas=false
    weak var thumbnail:ActionThumbnail?
    private let pet=CALayer(), ball=CALayer()
    private var marks: GuideMarks?
    var activeGuideMarks:Bool { marks != nil }
    private let sleep=SleepMarks()
    var animatingSleep:Bool { sleep.isAnimating }
    func stopSleep() {sleep.stop()}
    private var hadSleep=false
    // Frame order matters. A wake or a clip replaces both the body and the
    // native marks in the very same transaction, without a stale Z or flash.
    private func setSleep(_ packet: [Any]) {
        guard packet.count==10, let a=packet[9] as? [Double],a.count==7,
              a.allSatisfy(\.isFinite), abs(a[0])<=bounds.width+400,abs(a[1])<=bounds.height+400,
              (0.01...8).contains(a[2]),(0...1).contains(a[3]),(0.25...30).contains(a[4]),
              (0...1).contains(a[5]),(0...1).contains(a[6]), let layer else {
            if hadSleep {stopSleep();hadSleep=false}
            return
        }
        let target=FrameClock.target(FrameClock.motion,peak:window?.screen?.maximumFramesPerSecond ?? 60,
                                     lowPower:ProcessInfo.processInfo.isLowPowerModeEnabled)
        sleep.update(x:a[0],y:a[1],scale:a[2],phase:a[3],period:a[4],alpha:Float(a[5]),
                     fade:a[6],in:layer,hz:target)
        hadSleep=true
    }


    // Annotations and the pet share a single transaction. The guide history
    // contains only local stage coordinates, and is discarded on close.
    private final class GuideMarks {
        private let line=CAShapeLayer(), lead=CAShapeLayer(), ring=CAShapeLayer()
        private let target=CAShapeLayer(), paws=CAShapeLayer(), halo=CAShapeLayer()
        private var tail:[(Double,CGPoint)]=[]
        private var pathID:CGFloat=0
        private var height:CGFloat=0
        private var layers:[CAShapeLayer]{[line,lead,ring,halo,target,paws]}
        init(_ parent:CALayer) {
            for l in layers {
                l.fillColor=nil
                l.zPosition=2
                l.lineCap = .round
                l.lineJoin = .round
                l.lineWidth=2
                parent.addSublayer(l)
            }
            line.strokeColor=NSColor(srgbRed:0,green:0.64,blue:0.71,alpha:0.72).cgColor
            lead.strokeColor=line.strokeColor;lead.lineWidth=1.5;lead.lineDashPattern=[4,3]
            ring.strokeColor=LabInk.orange.cgColor;ring.lineWidth=1.6
            halo.strokeColor=NSColor.white.withAlphaComponent(0.9).cgColor;halo.lineWidth=3.8
            target.strokeColor=NSColor(srgbRed:0.91,green:0.25,blue:0.27,alpha:1).cgColor
            paws.strokeColor=NSColor(srgbRed:0.06,green:0.60,blue:0.32,alpha:1).cgColor
        }
        func detach(){for l in layers {l.removeFromSuperlayer()}}
        func draw(_ a:[CGFloat],_ room:CGRect,_ now:Double,_ density:CGFloat) {
            if line.contentsScale != density {
                for shape in layers { shape.contentsScale = density }
            }
            func point(_ i:Int)->CGPoint {CGPoint(x:a[i],y:room.height-a[i+1])}
            if room.height != height || pathID != a[0] {
                tail.removeAll(keepingCapacity:true)
                pathID=a[0];height=room.height
                line.path=nil;lead.path=nil
            }
            if pathID>0 {
                let body=point(1), path=CGMutablePath()
                if let first=tail.first, now-first.0>1.2 {tail.removeAll{now-$0.0>1.2}}
                if tail.isEmpty || (tail.last!.1 != body && now-tail.last!.0>=0.014) {
                    tail.append((now,body))
                }
                if let first=tail.first {
                    path.move(to:first.1)
                    for p in tail.dropFirst() { path.addLine(to:p.1) }
                    path.addLine(to:body)
                }
                line.path=path
                let dash=CGMutablePath()
                dash.move(to:body);dash.addLine(to:point(3));lead.path=dash
            }
            if a[5] == 1 {
                let p=point(6)
                ring.path=CGPath(ellipseIn:CGRect(x:p.x-7,y:p.y-7,width:14,height:14),transform:nil)
            } else {ring.path=nil}
            guard a[5] == 2 else {target.path=nil;paws.path=nil;halo.path=nil;return}
            func cross(_ path:CGMutablePath,_ p:CGPoint,_ diagonal:Bool) {
                let dx:CGFloat=diagonal ? 5:7, dy:CGFloat=diagonal ? 5:0
                path.move(to:CGPoint(x:p.x-dx,y:p.y-dy));path.addLine(to:CGPoint(x:p.x+dx,y:p.y+dy))
                path.move(to:CGPoint(x:p.x-dy,y:p.y+dx));path.addLine(to:CGPoint(x:p.x+dy,y:p.y-dx))
            }
            let aim=CGMutablePath(), contact=CGMutablePath()
            cross(aim,point(6),false)
            for i in stride(from:8,to:a.count,by:2) {cross(contact,point(i),true)}
            let stroke=CGMutablePath()
            stroke.addPath(aim);stroke.addPath(contact)
            target.path=aim;paws.path=contact;halo.path=stroke
        }
    }
    // The self-check reads the bitmap in the presentation tree once
    // per display tick. Position changes alone cannot advance this count.
    var visibleBody:CGImage? {
        guard let layer=pet.presentation(), !layer.isHidden,layer.opacity>0,
              let frame=layer.contents,CFGetTypeID(frame as CFTypeRef)==CGImage.typeID else{return nil}
        return (frame as! CGImage)
    }
    var ready:Bool { pet.contents != nil }
    // Divide the real source bitmap size by its final onscreen size. This
    // observes the delivered sprites, independently of the WebView's report.
    var displayScale:CGFloat? {
        guard let contents=pet.contents, CFGetTypeID(contents as CFTypeRef)==CGImage.typeID,
              pet.bounds.width>0, pet.bounds.height>0 else{return nil}
        let bitmap=contents as! CGImage
        return min(CGFloat(bitmap.width)/pet.bounds.width,CGFloat(bitmap.height)/pet.bounds.height)
    }
    private(set) var presented=0
    private(set) var failed=false
    private(set) var lastPresentation:Double=0
    var sample:((Double)->Void)?
    override init(frame:NSRect) {
        super.init(frame:frame)
        wantsLayer=true
        layer?.masksToBounds=true
        // Both the desktop and the playground keep yarn below the pet and guides.
        ball.zPosition = -1
        layer?.addSublayer(pet)
        layer?.addSublayer(ball)
    }
    required init?(coder:NSCoder){fatalError()}
    override func hitTest(_ point:NSPoint)->NSView? { nil }
    // Transparent pixels dominate the two small canvases. Each payload is
    // [width,height] followed by [offset,count,RGBA...] spans, in device pixels.
    // The high bit on count means one premultiplied colour fills the span.
    private func decode(_ raw:Any, margin:(Int,Int)) -> CGImage? {
        guard let value=raw as? String, !value.isEmpty, value.utf8.count<24000000,
              let data=Data(base64Encoded:value),data.count>=8,data.count%4==0 else {return nil}
        return data.withUnsafeBytes { buf -> CGImage? in
            let src=buf.bindMemory(to:UInt32.self)
            let w=Int(src[0]),h=Int(src[1])
            guard w>0 && w<=2048 && h>0 && h<=2048 else{return nil}
            let area=w*h
            let (mx,my)=margin, width=w+2*mx, height=h+2*my
            guard width*height<=4096*2048 else{return nil}
            // Give Core Graphics the resolved allocation directly. A dragged
            // frame has two padded surfaces, and neither needs a second
            // full-size copy of its transparent margins. The provider owns
            // its storage until the last presentation layer lets it go.
            let size=width*height*4
            guard let bytes=calloc(1,size) else{return nil}
            guard let provider=CGDataProvider(dataInfo:nil,data:bytes,size:size,releaseData:{
                _,data,_ in free(UnsafeMutableRawPointer(mutating:data))
            }) else{free(bytes);return nil}
            let dst=UnsafeMutableRawBufferPointer(start:bytes,count:size)
            let valid:Bool = {
                var i=2, end=0
                while i+2<=src.count {
                    let p=Int(src[i]), n=Int(src[i+1] & 0x7fff_ffff)
                    let solid=src[i+1] & 0x8000_0000 != 0
                    i+=2
                    guard p>=end && p<=area && n>0 && n<=area-p else{return false}
                    guard (solid ? 1 : n)<=src.count-i else{return false}
                    // Runs are linear in the source; a single run can span
                    // several rows. Skip each row's side margins exactly.
                    var offset=p
                    while offset<p+n {
                        let column=offset%w
                        let count=mx==0 ? n : min(w-column,p+n-offset)
                        let index=(offset/w+my)*width+column+mx
                        let dest=dst.baseAddress!.advanced(by:4*index)
                        if solid {
                            dest.initializeMemory(as:UInt32.self,repeating:src[i],count:count)
                        } else {
                            memcpy(dest,buf.baseAddress!.advanced(by:i*4),count*4)
                            i+=count
                        }
                        offset+=count
                    }
                    if solid {i+=1}
                    end=p+n
                }
                guard i==src.count else { return false }
                if !resolvedCanvas { SpriteCoverage.smooth(dst.bindMemory(to:UInt32.self),width:w,height:h) }
                return true
            }()
            guard valid else{return nil}
            return CGImage(width:width,height:height,bitsPerComponent:8,bitsPerPixel:32,bytesPerRow:width*4,
                           space:Self.colorSpace,bitmapInfo:CGBitmapInfo(rawValue:CGImageAlphaInfo.premultipliedLast.rawValue),
                           provider:provider,decode:nil,shouldInterpolate:true,intent:.defaultIntent)
        }
    }
    private static let colorSpace=CGColorSpace(name:CGColorSpace.sRGB)!
    private func place(_ layer:CALayer,_ image:CGImage,_ x:CGFloat,_ top:CGFloat,_ scale:CGFloat) {
        let h=CGFloat(image.height)/scale
        layer.frame=CGRect(x:x,y:bounds.height-top-h,width:CGFloat(image.width)/scale,height:h)
        layer.contentsScale=scale
        layer.contents=image
    }
    private var carryPositions:(CGPoint,CGPoint,CGFloat)?
    private var followPosition:(CGPoint,CGFloat)?
    var canFollow:Bool { followPosition != nil }

    // Only queried at a late handoff. Margins and cropped sprite bounds
    // change across poses, so use the opaque body of our own retained
    // bitmap, independent of coat colour, shadows and transparent padding.
    var followCenter:CGPoint? {
        guard let (_,d)=followPosition,let raw=pet.contents,
              CFGetTypeID(raw as CFTypeRef)==CGImage.typeID else {return nil}
        let image=raw as! CGImage
        guard image.bitsPerPixel==32,let data=image.dataProvider?.data,
              let bytes=CFDataGetBytePtr(data),
              CFDataGetLength(data)>=image.bytesPerRow*image.height else {return nil}
        var n=0,x=0,y=0
        for j in 0..<image.height {
            let row=bytes.advanced(by:j*image.bytesPerRow)
            for i in 0..<image.width where row[i*4+3]>=180 {
                n+=1;x+=i;y+=j
            }
        }
        guard n>0 else {return nil}
        return CGPoint(x:pet.frame.minX+(CGFloat(x)/CGFloat(n)+0.5)/d,
                       y:pet.frame.maxY-(CGFloat(y)/CGFloat(n)+0.5)/d)
    }
    // Translate both layers from their unmodified anchors, in device
    // pixels. Fractional deltas never accumulate or soften bitmap edges.
    func placeCarry(_ delta:CGPoint) {
        guard pet.contents != nil else {return}
        let cat:CGPoint, d:CGFloat, toy:CGPoint?
        if let (p,b,scale)=carryPositions,ball.contents != nil {
            cat=p;toy=b;d=scale
        } else if let (p,scale)=followPosition,ball.contents == nil {
            cat=p;toy=nil;d=scale
        } else {return}
        let x=(delta.x*d).rounded()/d, y=(delta.y*d).rounded()/d
        CATransaction.begin();CATransaction.setDisableActions(true)
        pet.position=CGPoint(x:cat.x+x,y:cat.y+y)
        if let toy {ball.position=CGPoint(x:toy.x+x,y:toy.y+y)}
        CATransaction.commit()
    }
    func clear(failure:Bool=false) {
        carryPositions=nil;followPosition=nil
        failed=failure
        thumbnail?.clear(fallback:failure)
        CATransaction.begin();CATransaction.setDisableActions(true)
        stopSleep()
        marks?.detach();marks=nil
        petMargin=Margin();ballMargin=Margin()
        pet.contents=nil;ball.contents=nil
        CATransaction.commit()
    }
    func update(_ data:Any?) -> Bool {
        guard let v=data as? [Any],(8...11).contains(v.count),let d=v[0] as? CGFloat,d>0,
              let x=v[1] as? CGFloat,let y=v[2] as? CGFloat,
              let bx=v[4] as? CGFloat,let by=v[5] as? CGFloat,v[7] is Bool,
              d.isFinite,x.isFinite,y.isFinite,bx.isFinite,by.isFinite else {return false}
        let m=resolvedCanvas ? petMargin.advance(CGPoint(x:x,y:y),d) : (0,0)
        guard let cat=decode(v[3],margin:m) else {return false}
        let b=resolvedCanvas ? ballMargin.advance(CGPoint(x:bx,y:by),d) : (0,0)
        let toy=decode(v[6],margin:b)
        if toy==nil && (v[6] as? String) != "" {return false}
        CATransaction.begin();CATransaction.setDisableActions(true)
        place(pet,cat,x-CGFloat(m.0)/d,y-CGFloat(m.1)/d,d)
        if v.count==11, let anchor=v[10] as? [CGFloat] {
            thumbnail?.present(cat,density:d,anchor:anchor)
        }
        if let toy {
            place(ball,toy,bx-CGFloat(b.0)/d,by-CGFloat(b.1)/d,d)
            if resolvedCanvas, v.count==9, let alpha=v[8] as? NSNumber {
                ball.opacity=min(1,max(0,alpha.floatValue))
            }
        } else {ball.contents=nil;ballMargin=Margin()}
        carryPositions = resolvedCanvas && toy != nil ? (pet.position,ball.position,d) : nil
        followPosition = resolvedCanvas && toy == nil && v.count==10 && (v[9] as? String)=="follow"
            ? (pet.position,d) : nil
        setSleep(v)
        if v.count>=9,let points=v[8] as? [CGFloat],[8,10,12].contains(points.count),
           points.allSatisfy({$0.isFinite && abs($0)<1_000_000}),let layer {
            if marks == nil {marks=GuideMarks(layer)}
            marks?.draw(points,bounds,ProcessInfo.processInfo.systemUptime,d)
        } else if let prior=marks { prior.detach();marks=nil }
        CATransaction.commit()
        presented+=1
        lastPresentation=ProcessInfo.processInfo.systemUptime
        sample?(lastPresentation)
        return true
    }
}
