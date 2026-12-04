import AppKit
import PDFKit
import RMirrorKit
import SwiftUI

/// One page of handwriting as a PDF on the left, its recognised text on the right, on cream paper.
/// Written to be reused as the reader's page view: it knows nothing about first run.
/// It has no height of its own beyond `height`, so a window can measure it at a fixed size.
struct PageBesideText: View {
    let pdf: Data
    let text: String
    /// Read aloud for the page image and for the text beside it.
    let pageLabel: String
    let textLabel: String

    static let height: CGFloat = 400
    /// The page keeps the reMarkable's 3:4 shape, so its column is this wide.
    static let pageWidth: CGFloat = 300

    private var lines: [PageTextLine] { PageMarkdown.lines(text) }

    var body: some View {
        HStack(alignment: .top, spacing: Theme.Space.l) {
            PDFPageView(data: pdf, label: pageLabel)
                .frame(width: Self.pageWidth, height: Self.height)
                .accessibilityLabel(pageLabel)
            ScrollView {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                        row(line)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Theme.Space.s)
                // The words can be copied.
                .textSelection(.enabled)
            }
            .frame(height: Self.height)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(textLabel)
        }
        .padding(Theme.Space.l)
        .frame(maxWidth: .infinity)
        .background(Theme.Paper.background)
        .clipShape(RoundedRectangle(cornerRadius: Theme.cornerRadius))
        .overlay(RoundedRectangle(cornerRadius: Theme.cornerRadius).stroke(Theme.border))
    }

    @ViewBuilder
    private func row(_ line: PageTextLine) -> some View {
        switch line.kind {
        case .heading(let level):
            Text(line.text)
                .font((level == 1 ? Font.title2 : Font.title3).weight(.semibold))
                .foregroundStyle(Theme.Paper.heading)
                .padding(.top, 4)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
        case .body:
            Text(line.text)
                .font(Theme.Font.reading)
                .foregroundStyle(Theme.Paper.text)
                .fixedSize(horizontal: false, vertical: true)
        case .blank:
            Spacer().frame(height: 8)
        }
    }
}

/// A `PDFView` with no chrome: one page, scaled to fit, white paper with a soft shadow on the cream.
/// The document is made once from the data; an update with the same data does nothing.
private struct PDFPageView: NSViewRepresentable {
    let data: Data
    let label: String

    /// A cheap stand-in for the loaded data (size and end bytes), so an update need not compare the whole PDF.
    final class Coordinator { var token: Int? }
    private var token: Int { data.count &* 31 &+ (data.first.map(Int.init) ?? 0) &+ (data.last.map(Int.init) ?? 0) &* 7 }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayMode = .singlePage
        view.displaysPageBreaks = true
        view.pageShadowsEnabled = true
        view.backgroundColor = NSColor.palette(Palette.paper)
        view.setAccessibilityLabel(label)
        view.document = PDFDocument(data: data)
        context.coordinator.token = token
        return view
    }

    func updateNSView(_ view: PDFView, context: Context) {
        guard context.coordinator.token != token else { return }
        context.coordinator.token = token
        view.document = PDFDocument(data: data)
    }
}
