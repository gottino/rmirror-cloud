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

    static let height: CGFloat = 400
    /// The page keeps the reMarkable's 3:4 shape, so its column is this wide.
    static let pageWidth: CGFloat = 300

    private var lines: [PageTextLine] { PageMarkdown.lines(text) }

    var body: some View {
        HStack(alignment: .top, spacing: Theme.Space.l) {
            PDFPageView(data: pdf)
                .frame(width: Self.pageWidth, height: Self.height)
                .accessibilityLabel(OnboardingCopy.pageAccessibility)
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
            .accessibilityLabel(OnboardingCopy.pageTextAccessibility)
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
                .font(.system(size: level == 1 ? 22 : 18, weight: .semibold))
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

    final class Coordinator { var loaded: Data? }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayMode = .singlePage
        view.displaysPageBreaks = true
        view.pageShadowsEnabled = true
        view.backgroundColor = NSColor.palette(Palette.paper)
        view.setAccessibilityLabel(OnboardingCopy.pageAccessibility)
        view.document = PDFDocument(data: data)
        context.coordinator.loaded = data
        return view
    }

    func updateNSView(_ view: PDFView, context: Context) {
        guard context.coordinator.loaded != data else { return }
        context.coordinator.loaded = data
        view.document = PDFDocument(data: data)
    }
}
