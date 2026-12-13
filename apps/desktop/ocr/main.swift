/**
 * Reads the text of scanned PDFs and photos with Apple Vision, and writes searchable copies of
 * scanned PDFs. See apps/desktop/src/main/core/document-text/ocr-helper.ts for the protocol.
 *
 *   pond-ocr text <file> [--max-pages N] [--max-chars N] [--max-pixels N]
 *   pond-ocr searchable <in.pdf> <out.pdf> [--max-pages N] [--max-pixels N]
 *
 * Both print one JSON object on stdout. `searchable` prints the same pages as `text`.
 */
import CoreGraphics
import CoreText
import Foundation
import ImageIO
import Vision

let protocolVersion = 1

/** Rendering scale for PDF pages: 300 dpi reads small print on bills and payslips. */
let renderDpi: CGFloat = 300
/** About 12 MP per page: an A4 page at 300 dpi is 8.7 MP. */
let defaultMaxPixels = 12_000_000
/** Vision's accurate mode slows sharply past this side length without reading more. */
let maxSide: CGFloat = 6000
let defaultMaxPages = 500

enum Failure: Error {
    case usage(String)
    case unreadable(String)
    case locked
    case unsupported(String)
    case failed(String)

    var code: String {
        switch self {
        case .usage: return "usage"
        case .unreadable: return "unreadable"
        case .locked: return "locked"
        case .unsupported: return "unsupported"
        case .failed: return "failed"
        }
    }

    var status: Int32 {
        switch self {
        case .usage: return 2
        case .unreadable: return 3
        case .locked: return 4
        case .unsupported: return 5
        case .failed: return 1
        }
    }

    var message: String {
        switch self {
        case let .usage(text), let .unreadable(text), let .unsupported(text), let .failed(text): return text
        case .locked: return "The PDF is password protected."
        }
    }
}

struct Line {
    let text: String
    /** Vision's normalized box: origin at the bottom left, like PDF space. */
    let box: CGRect
    let confidence: Float
}

struct Page {
    let index: Int
    let width: Int
    let height: Int
    let lines: [Line]

    /** Lines in reading order: rows from the top, left to right inside a row. */
    var text: String {
        rows.map { row in row.map(\.text).joined(separator: " ") }.joined(separator: "\n")
    }

    var rows: [[Line]] {
        let sorted = lines.sorted { $0.box.maxY > $1.box.maxY }
        var rows: [[Line]] = []
        var floor = CGFloat.infinity
        for line in sorted {
            if !rows.isEmpty, line.box.midY >= floor {
                rows[rows.count - 1].append(line)
                floor = max(floor, line.box.minY)
            } else {
                rows.append([line])
                floor = line.box.minY
            }
        }
        return rows.map { $0.sorted { $0.box.minX < $1.box.minX } }
    }

    var json: [String: Any] {
        [
            "index": index,
            "width": width,
            "height": height,
            "text": text,
            "lines": rows.joined().map { line in
                [
                    "text": line.text,
                    /** Top-left origin, normalized to the page: [x, y, width, height]. */
                    "box": [
                        round4(line.box.minX),
                        round4(1 - line.box.maxY),
                        round4(line.box.width),
                        round4(line.box.height),
                    ],
                    "confidence": round4(CGFloat(line.confidence)),
                ] as [String: Any]
            },
        ]
    }
}

/** Four decimals as a decimal number, so the JSON carries 0.0821 and not 0.08210000000000001. */
func round4(_ value: CGFloat) -> NSDecimalNumber {
    NSDecimalNumber(value: (Double(value) * 10000).rounded()).multiplying(byPowerOf10: -4)
}

func write(_ object: [String: Any], status: Int32) -> Never {
    var payload = object
    payload["version"] = protocolVersion
    let data = (try? JSONSerialization.data(withJSONObject: payload)) ??
        Data(#"{"version":1,"ok":false,"error":"failed","message":"Could not encode the result."}"#.utf8)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
    exit(status)
}

func recognize(_ image: CGImage) throws -> [Line] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.recognitionLanguages = ["fr-FR", "en-US"]
    if #available(macOS 13.0, *) {
        request.automaticallyDetectsLanguage = true
    }
    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    try handler.perform([request])
    return (request.results ?? []).compactMap { observation in
        guard let candidate = observation.topCandidates(1).first else { return nil }
        let text = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return nil }
        return Line(text: text, box: observation.boundingBox, confidence: candidate.confidence)
    }
}

/** The page as drawn: crop box, turned by its rotation. */
func pageSize(_ page: CGPDFPage) -> CGSize {
    let box = page.getBoxRect(.cropBox)
    let turned = abs(page.rotationAngle) % 180 == 90
    return turned ? CGSize(width: box.height, height: box.width) : box.size
}

func drawPage(_ page: CGPDFPage, in context: CGContext, size: CGSize) {
    let rect = CGRect(origin: .zero, size: size)
    context.concatenate(page.getDrawingTransform(.cropBox, rect: rect, rotate: 0, preserveAspectRatio: true))
    context.clip(to: page.getBoxRect(.cropBox))
    context.drawPDFPage(page)
}

func render(_ page: CGPDFPage, maxPixels: Int) throws -> CGImage {
    let size = pageSize(page)
    guard size.width > 0, size.height > 0 else { throw Failure.unreadable("A page has no size.") }
    let scale = min(
        renderDpi / 72,
        sqrt(CGFloat(maxPixels) / (size.width * size.height)),
        maxSide / max(size.width, size.height)
    )
    let width = max(1, Int((size.width * scale).rounded()))
    let height = max(1, Int((size.height * scale).rounded()))
    guard let context = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceGray(),
        bitmapInfo: CGImageAlphaInfo.none.rawValue
    ) else { throw Failure.failed("Could not allocate a page image.") }
    context.setFillColor(gray: 1, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    context.interpolationQuality = .high
    context.scaleBy(x: scale, y: scale)
    drawPage(page, in: context, size: size)
    guard let image = context.makeImage() else { throw Failure.failed("Could not render a page.") }
    return image
}

func openPdf(_ url: URL) throws -> CGPDFDocument {
    guard let document = CGPDFDocument(url as CFURL) else {
        throw Failure.unreadable("The PDF could not be opened.")
    }
    if document.isEncrypted, !document.isUnlocked, !document.unlockWithPassword("") {
        throw Failure.locked
    }
    return document
}

func isPdf(_ url: URL) -> Bool {
    if url.pathExtension.lowercased() == "pdf" { return true }
    guard let handle = try? FileHandle(forReadingFrom: url) else { return false }
    defer { try? handle.close() }
    let head = (try? handle.read(upToCount: 1024)) ?? Data()
    return head.range(of: Data("%PDF-".utf8)) != nil
}

func pdfPages(_ url: URL, maxPages: Int, maxChars: Int, maxPixels: Int) throws -> (count: Int, pages: [Page]) {
    let document = try openPdf(url)
    var pages: [Page] = []
    var chars = 0
    let last = min(document.numberOfPages, maxPages)
    if last == 0 { return (document.numberOfPages, []) }
    for number in 1 ... last {
        if chars >= maxChars { break }
        try autoreleasepool {
            guard let page = document.page(at: number) else { return }
            let image = try render(page, maxPixels: maxPixels)
            let result = Page(index: number - 1, width: image.width, height: image.height, lines: try recognize(image))
            chars += result.text.count
            pages.append(result)
        }
    }
    return (document.numberOfPages, pages)
}

func imagePages(_ url: URL, maxPages: Int, maxChars: Int, maxPixels: Int) throws -> (count: Int, pages: [Page]) {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else {
        throw Failure.unreadable("The image could not be opened.")
    }
    let count = CGImageSourceGetCount(source)
    if count == 0 { throw Failure.unsupported("This file is not an image macOS can read.") }
    var pages: [Page] = []
    var chars = 0
    for index in 0 ..< min(count, maxPages) {
        if chars >= maxChars { break }
        try autoreleasepool {
            let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any]
            let width = (properties?[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue ?? 0
            let height = (properties?[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue ?? 0
            let area = max(1, width * height)
            let longest = max(width, height)
            let fit = min(1, sqrt(Double(maxPixels) / area), Double(maxSide) / max(1, longest))
            /** A thumbnail with the transform applies EXIF orientation and keeps the pixel cap. */
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: true,
                kCGImageSourceThumbnailMaxPixelSize: max(1, Int((longest * fit).rounded())),
            ]
            guard let image = CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary) else {
                throw Failure.unreadable("The image could not be decoded.")
            }
            let result = Page(index: index, width: image.width, height: image.height, lines: try recognize(image))
            chars += result.text.count
            pages.append(result)
        }
    }
    return (count, pages)
}

/** No ligatures and no kerning: viewers split a ligature glyph or a kerned gap into separate words. */
func makeLine(_ text: String, size: CGFloat) -> CTLine {
    let font = CTFontCreateWithName("Helvetica" as CFString, size, nil)
    let attributed = NSAttributedString(
        string: text,
        attributes: [
            NSAttributedString.Key(kCTFontAttributeName as String): font,
            NSAttributedString.Key(kCTLigatureAttributeName as String): 0,
            NSAttributedString.Key(kCTKernAttributeName as String): 0,
        ]
    )
    return CTLineCreateWithAttributedString(attributed)
}

func lineWidth(_ text: String, size: CGFloat) -> CGFloat {
    CGFloat(CTLineGetTypographicBounds(makeLine(text, size: size), nil, nil, nil))
}

/** Draws text the reader never sees, scaled so each recognised line covers its box. */
func overlay(_ lines: [Line], in context: CGContext, size: CGSize) {
    context.saveGState()
    defer { context.restoreGState() }
    context.setTextDrawingMode(.invisible)
    for line in lines {
        let box = CGRect(
            x: line.box.minX * size.width,
            y: line.box.minY * size.height,
            width: line.box.width * size.width,
            height: line.box.height * size.height
        )
        if box.width < 1 || box.height < 1 { continue }
        /** Sized by width so the line needs little stretching; viewers read a wide stretch as gaps between letters. */
        let natural = lineWidth(line.text, size: 1)
        if natural <= 0 { continue }
        let fontSize = min(max(box.width / natural, box.height * 0.5), box.height * 1.5)
        let ctLine = makeLine(line.text, size: fontSize)
        let width = CGFloat(CTLineGetTypographicBounds(ctLine, nil, nil, nil))
        if width <= 0 { continue }
        context.textMatrix = CGAffineTransform(scaleX: box.width / width, y: 1)
        /** The baseline sits near the bottom of the box; descenders fill the rest. */
        context.textPosition = CGPoint(x: box.minX, y: box.minY + box.height * 0.2)
        CTLineDraw(ctLine, context)
    }
}

/**
 * Each original page is drawn as it is, so its images and vectors keep their encoding, then the
 * recognised lines go on top as invisible text. Pages past the cap are copied without text.
 */
func searchable(input: URL, output: URL, maxPages: Int, maxPixels: Int) throws -> (count: Int, pages: [Page]) {
    let document = try openPdf(input)
    let temporary = output.deletingLastPathComponent()
        .appendingPathComponent(".\(output.lastPathComponent).\(ProcessInfo.processInfo.processIdentifier).tmp")
    var media = CGRect(x: 0, y: 0, width: 612, height: 792)
    var info: [CFString: Any] = [kCGPDFContextCreator: "Pond"]
    if let title = document.info.flatMap({ dictionary -> String? in
        var value: CGPDFStringRef?
        guard CGPDFDictionaryGetString(dictionary, "Title", &value), let value else { return nil }
        return CGPDFStringCopyTextString(value) as String?
    }) {
        info[kCGPDFContextTitle] = title
    }
    guard let context = CGContext(temporary as CFURL, mediaBox: &media, info as CFDictionary) else {
        throw Failure.failed("Could not create the searchable copy.")
    }
    var pages: [Page] = []
    var closed = false
    defer {
        if !closed { context.closePDF() }
        try? FileManager.default.removeItem(at: temporary)
    }
    for number in 1 ... max(1, document.numberOfPages) where number <= document.numberOfPages {
        try autoreleasepool {
            guard let page = document.page(at: number) else { return }
            let size = pageSize(page)
            var box = CGRect(origin: .zero, size: size)
            let boxData = NSData(bytes: &box, length: MemoryLayout<CGRect>.size)
            context.beginPDFPage([kCGPDFContextMediaBox: boxData] as CFDictionary)
            context.saveGState()
            drawPage(page, in: context, size: size)
            context.restoreGState()
            if number <= maxPages {
                let image = try render(page, maxPixels: maxPixels)
                let result = Page(index: number - 1, width: image.width, height: image.height, lines: try recognize(image))
                /** Reading order, so a viewer that copies the page gets rows top to bottom. */
                overlay(Array(result.rows.joined()), in: context, size: size)
                pages.append(result)
            }
            context.endPDFPage()
        }
    }
    context.closePDF()
    closed = true
    if FileManager.default.fileExists(atPath: output.path) {
        try FileManager.default.removeItem(at: output)
    }
    try FileManager.default.moveItem(at: temporary, to: output)
    return (document.numberOfPages, pages)
}

func intOption(_ arguments: [String], _ name: String, _ fallback: Int) throws -> Int {
    guard let index = arguments.firstIndex(of: name) else { return fallback }
    guard index + 1 < arguments.count, let value = Int(arguments[index + 1]), value > 0 else {
        throw Failure.usage("\(name) needs a positive number.")
    }
    return value
}

func positional(_ arguments: [String]) -> [String] {
    var result: [String] = []
    var skip = false
    for argument in arguments {
        if skip { skip = false; continue }
        if argument.hasPrefix("--") { skip = true; continue }
        result.append(argument)
    }
    return result
}

func readable(_ path: String) throws -> URL {
    let url = URL(fileURLWithPath: path)
    var directory: ObjCBool = false
    guard FileManager.default.fileExists(atPath: url.path, isDirectory: &directory), !directory.boolValue else {
        throw Failure.unreadable("The file does not exist.")
    }
    guard FileManager.default.isReadableFile(atPath: url.path) else {
        throw Failure.unreadable("The file cannot be read.")
    }
    return url
}

func run() throws -> Never {
    let arguments = Array(CommandLine.arguments.dropFirst())
    let words = positional(arguments)
    let maxPages = try intOption(arguments, "--max-pages", defaultMaxPages)
    let maxPixels = try intOption(arguments, "--max-pixels", defaultMaxPixels)
    switch words.first {
    case "text":
        guard words.count == 2 else { throw Failure.usage("Usage: pond-ocr text <file>") }
        let maxChars = try intOption(arguments, "--max-chars", Int.max)
        let url = try readable(words[1])
        let pdf = isPdf(url)
        let result = pdf
            ? try pdfPages(url, maxPages: maxPages, maxChars: maxChars, maxPixels: maxPixels)
            : try imagePages(url, maxPages: maxPages, maxChars: maxChars, maxPixels: maxPixels)
        write([
            "ok": true,
            "kind": pdf ? "pdf" : "image",
            "pageCount": result.count,
            "pages": result.pages.map(\.json),
        ], status: 0)
    case "searchable":
        guard words.count == 3 else { throw Failure.usage("Usage: pond-ocr searchable <in.pdf> <out.pdf>") }
        let input = try readable(words[1])
        guard isPdf(input) else { throw Failure.unsupported("Only PDFs get a searchable copy.") }
        let output = URL(fileURLWithPath: words[2])
        if output.standardizedFileURL.path == input.standardizedFileURL.path {
            throw Failure.usage("The copy must not replace the original.")
        }
        let result = try searchable(input: input, output: output, maxPages: maxPages, maxPixels: maxPixels)
        write([
            "ok": true,
            "kind": "pdf",
            "pageCount": result.count,
            "pages": result.pages.map(\.json),
        ], status: 0)
    default:
        throw Failure.usage("Usage: pond-ocr text <file> | pond-ocr searchable <in.pdf> <out.pdf>")
    }
}

@main
enum PondOcr {
    static func main() {
        do {
            try run()
        } catch let failure as Failure {
            write(["ok": false, "error": failure.code, "message": failure.message], status: failure.status)
        } catch {
            write(["ok": false, "error": "failed", "message": error.localizedDescription], status: 1)
        }
    }
}
