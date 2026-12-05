import AppKit
import RMirrorKit
import SwiftUI

/// What a row's coloured dot means. The words always say it too; the dot is never on its own.
enum StatusKind {
    case synced, waiting
}

/// The notebook list: a system `NSOutlineView` with a checkbox on every row (mixed on a folder when
/// some of its notebooks sync), the system's alternating rows, selection, disclosure triangles,
/// arrow keys (Right and Left open and close folders) and type-select. Space flips the selected row's
/// checkbox; Return does nothing. The Recent view hands it a flat list.
///
/// Updates stay cheap: the data is reloaded only when `tree` changes; otherwise only the rows on
/// screen are refreshed. The selection and scroll position survive a reload.
struct NotebookOutlineView: NSViewRepresentable {
    let tree: NotebookOutline
    let title: (TreeItem) -> String
    /// A second line under the name (the folder path in the Recent view), or nil.
    let detail: (TreeItem) -> String?
    let checkState: (TreeItem) -> NSControl.StateValue
    let status: (TreeItem) -> (text: String, kind: StatusKind?)
    /// VoiceOver label and help for the row's checkbox.
    let accessibility: (TreeItem) -> (label: String, help: String)
    let onToggle: (TreeItem) -> Void
    @Binding var expanded: Set<String>
    @Binding var selection: TreeItem?
    /// Rows with a second line (`detail`).
    var tallRows = false
    /// The outline gained (true) or lost (false) the keyboard.
    var onKeyboardFocus: (Bool) -> Void = { _ in }

    static let rowHeight: CGFloat = 28
    static let tallRowHeight: CGFloat = 40

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let outline = Coordinator.makeOutline()
        let coordinator = context.coordinator
        outline.dataSource = coordinator
        outline.delegate = coordinator
        outline.onSpace = { [weak coordinator] in coordinator?.toggleSelectedRow() }
        outline.onKeyboardFocus = { [weak coordinator] focused in coordinator?.parent.onKeyboardFocus(focused) }
        coordinator.outline = outline

        let scroll = NSScrollView()
        scroll.documentView = outline
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.drawsBackground = false
        scroll.borderType = .noBorder

        coordinator.apply(self)
        coordinator.installSearchFieldDownKey()
        return scroll
    }

    func updateNSView(_ nsView: NSScrollView, context: Context) {
        context.coordinator.apply(self)
    }

    static func dismantleNSView(_ nsView: NSScrollView, coordinator: Coordinator) {
        coordinator.uninstall()
    }

    // MARK: Coordinator

    @MainActor
    final class Coordinator: NSObject, NSOutlineViewDataSource, NSOutlineViewDelegate {
        /// `NSOutlineView` tells items apart by object identity, so each item keeps one box for as long
        /// as it is in the tree.
        final class Node: NSObject {
            let item: TreeItem
            init(_ item: TreeItem) { self.item = item }
        }

        fileprivate(set) var parent: NotebookOutlineView
        weak var outline: NotebookOutlineTable?
        private var content = NotebookOutline()
        private var nodes: [TreeItem: Node] = [:]
        private var appliedExpanded: Set<String> = []
        /// True while this code changes the outline, so its own expand, collapse and selection
        /// notifications are not mistaken for the user's.
        private var isApplying = false
        private var keyMonitor: Any?

        init(_ parent: NotebookOutlineView) {
            self.parent = parent
        }

        static func makeOutline() -> NotebookOutlineTable {
            let outline = NotebookOutlineTable()
            let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("notebook"))
            column.resizingMask = .autoresizingMask
            outline.addTableColumn(column)
            outline.outlineTableColumn = column
            outline.headerView = nil
            outline.style = .inset
            outline.usesAlternatingRowBackgroundColors = true
            outline.floatsGroupRows = false
            outline.allowsMultipleSelection = false
            outline.allowsEmptySelection = true
            outline.columnAutoresizingStyle = .firstColumnOnlyAutoresizingStyle
            outline.autoresizesOutlineColumn = false
            outline.rowSizeStyle = .custom
            outline.rowHeight = NotebookOutlineView.rowHeight
            outline.setAccessibilityLabel(MainCopy.listAccessibilityLabel)
            return outline
        }

        // MARK: Updates from SwiftUI

        func apply(_ view: NotebookOutlineView) {
            parent = view
            guard let outline else { return }
            isApplying = true
            defer { isApplying = false }

            let height = view.tallRows ? NotebookOutlineView.tallRowHeight : NotebookOutlineView.rowHeight
            if outline.rowHeight != height { outline.rowHeight = height }

            if view.tree != content {
                let scrollOrigin = outline.enclosingScrollView?.contentView.bounds.origin
                let keep = selectedItem ?? view.selection
                content = view.tree
                pruneNodes()
                outline.reloadData()
                syncExpansion(view.expanded, items: content.roots, collapseOthers: true)
                appliedExpanded = view.expanded
                select(keep, scroll: false)
                if let scrollOrigin, let clip = outline.enclosingScrollView?.contentView {
                    clip.scroll(to: scrollOrigin)
                    outline.enclosingScrollView?.reflectScrolledClipView(clip)
                }
            } else {
                if view.expanded != appliedExpanded {
                    syncExpansion(view.expanded, items: content.roots, collapseOthers: true)
                    appliedExpanded = view.expanded
                }
                refreshVisibleRows()
            }
            if view.selection != selectedItem { select(view.selection, scroll: true) }
        }

        /// Opens the folders in `open` and, with `collapseOthers`, closes the rest, from `items` down.
        /// A folder closed here also forgets which of its subfolders were open, so they open as `open` says.
        private func syncExpansion(_ open: Set<String>, items: [TreeItem], collapseOthers: Bool) {
            guard let outline else { return }
            for item in items {
                guard case .folder(let id) = item, let children = content.children[id] else { continue }
                let node = node(for: item)
                if open.contains(id) {
                    if !outline.isItemExpanded(node) { outline.expandItem(node) }
                    syncExpansion(open, items: children, collapseOthers: collapseOthers)
                } else if collapseOthers {
                    outline.collapseItem(node, collapseChildren: true)
                }
            }
        }

        private func refreshVisibleRows() {
            guard let outline else { return }
            outline.enumerateAvailableRowViews { rowView, row in
                guard let node = outline.item(atRow: row) as? Node,
                      let cell = rowView.view(atColumn: 0) as? NotebookOutlineCell else { return }
                configure(cell, for: node.item)
            }
        }

        private var selectedItem: TreeItem? {
            guard let outline, outline.selectedRow >= 0 else { return nil }
            return (outline.item(atRow: outline.selectedRow) as? Node)?.item
        }

        private func select(_ item: TreeItem?, scroll: Bool) {
            guard let outline else { return }
            let row = item.flatMap { nodes[$0] }.map { outline.row(forItem: $0) } ?? -1
            if row >= 0 {
                if outline.selectedRow != row { outline.selectRowIndexes([row], byExtendingSelection: false) }
                if scroll { outline.scrollRowToVisible(row) }
            } else if outline.selectedRow >= 0 {
                outline.deselectAll(nil)
            }
        }

        private func node(for item: TreeItem) -> Node {
            if let node = nodes[item] { return node }
            let node = Node(item)
            nodes[item] = node
            return node
        }

        private func pruneNodes() {
            var present = Set(content.roots)
            for children in content.children.values { present.formUnion(children) }
            nodes = nodes.filter { present.contains($0.key) }
        }

        // MARK: Cells

        /// The cell for one item, filled in. Also the seam the accessibility tests use.
        func makeCell(for item: TreeItem) -> NotebookOutlineCell {
            let cell = (outline?.makeView(withIdentifier: NotebookOutlineCell.identifier, owner: self)
                as? NotebookOutlineCell) ?? NotebookOutlineCell()
            cell.checkbox.target = self
            cell.checkbox.action = #selector(checkboxClicked(_:))
            configure(cell, for: item)
            return cell
        }

        private func configure(_ cell: NotebookOutlineCell, for item: TreeItem) {
            let status = parent.status(item)
            let accessibility = parent.accessibility(item)
            cell.show(NotebookOutlineCell.Content(
                isFolder: { if case .folder = item { return true } else { return false } }(),
                title: parent.title(item),
                detail: parent.detail(item),
                state: parent.checkState(item),
                status: status.text,
                statusKind: status.kind,
                accessibilityLabel: accessibility.label,
                accessibilityHelp: accessibility.help))
        }

        @objc func checkboxClicked(_ sender: NSButton) {
            guard let outline else { return }
            let row = outline.row(for: sender)
            guard row >= 0, let node = outline.item(atRow: row) as? Node else { return }
            parent.onToggle(node.item)
            // The checkbox stepped its own state on the click; show what the model says instead.
            refreshVisibleRows()
        }

        /// Space: flips the selected row's checkbox.
        func toggleSelectedRow() {
            guard let item = selectedItem else { return }
            parent.onToggle(item)
            refreshVisibleRows()
        }

        // MARK: Data source

        func outlineView(_ outlineView: NSOutlineView, numberOfChildrenOfItem item: Any?) -> Int {
            guard let node = item as? Node else { return content.roots.count }
            guard case .folder(let id) = node.item else { return 0 }
            return content.children[id]?.count ?? 0
        }

        func outlineView(_ outlineView: NSOutlineView, child index: Int, ofItem item: Any?) -> Any {
            guard let node = item as? Node, case .folder(let id) = node.item, let children = content.children[id] else {
                return self.node(for: content.roots[index])
            }
            return self.node(for: children[index])
        }

        func outlineView(_ outlineView: NSOutlineView, isItemExpandable item: Any) -> Bool {
            guard let node = item as? Node, case .folder(let id) = node.item else { return false }
            return !(content.children[id]?.isEmpty ?? true)
        }

        // MARK: Delegate

        func outlineView(_ outlineView: NSOutlineView, viewFor tableColumn: NSTableColumn?, item: Any) -> NSView? {
            guard let node = item as? Node else { return nil }
            return makeCell(for: node.item)
        }

        func outlineView(_ outlineView: NSOutlineView, typeSelectStringFor tableColumn: NSTableColumn?, item: Any) -> String? {
            (item as? Node).map { parent.title($0.item) }
        }

        func outlineViewSelectionDidChange(_ notification: Notification) {
            guard !isApplying else { return }
            let item = selectedItem
            if parent.selection != item { parent.selection = item }
        }

        func outlineViewItemDidExpand(_ notification: Notification) {
            guard !isApplying, let node = notification.userInfo?["NSObject"] as? Node,
                  case .folder(let id) = node.item else { return }
            var open = parent.expanded
            open.insert(id)
            // Its subfolders open as the remembered set says (Option-click opens them all instead).
            if !NSEvent.modifierFlags.contains(.option), let children = content.children[id] {
                isApplying = true
                syncExpansion(open, items: children, collapseOthers: true)
                isApplying = false
            }
            appliedExpanded = open
            parent.expanded = open
        }

        func outlineViewItemDidCollapse(_ notification: Notification) {
            guard !isApplying, let node = notification.userInfo?["NSObject"] as? Node,
                  case .folder(let id) = node.item else { return }
            var open = parent.expanded
            open.remove(id)
            appliedExpanded = open
            parent.expanded = open
        }

        // MARK: Down arrow from the search field

        /// Down in the search field moves the keyboard into the list, at its first row.
        func installSearchFieldDownKey() {
            guard keyMonitor == nil else { return }
            keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                guard let self, let outline = self.outline, let window = outline.window, event.window === window,
                      event.keyCode == 125,
                      event.modifierFlags.intersection([.command, .option, .control, .shift]).isEmpty,
                      let editor = window.firstResponder as? NSTextView, editor.isFieldEditor,
                      outline.numberOfRows > 0 else { return event }
                window.makeFirstResponder(outline)
                if outline.selectedRow < 0 { outline.selectRowIndexes([0], byExtendingSelection: false) }
                outline.scrollRowToVisible(outline.selectedRow)
                return nil
            }
        }

        func uninstall() {
            if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
            keyMonitor = nil
        }
    }
}

// MARK: - Outline view

/// The outline with the list's own keys: Space flips the selected row's checkbox and Return does
/// nothing. Everything else (arrows, type-select, Full Keyboard Access) is the system's. A Space typed
/// in the middle of a type-select ("meeting n") stays part of the name being typed.
final class NotebookOutlineTable: NSOutlineView {
    var onSpace: () -> Void = {}
    var onKeyboardFocus: (Bool) -> Void = { _ in }
    /// How long after a typed character a Space still belongs to type-select.
    var typeSelectWindow: TimeInterval = 1.0
    var now: () -> Date = Date.init
    private var lastCharacterKeyAt: Date?

    /// Space flips a checkbox unless a character was typed less than `window` ago (type-select is under way).
    static func shouldToggleOnSpace(lastCharacterKeyAt: Date?, now: Date, window: TimeInterval) -> Bool {
        guard let last = lastCharacterKeyAt else { return true }
        return now.timeIntervalSince(last) >= window
    }

    /// A key that types a character for type-select: a letter, digit, punctuation or symbol, with or
    /// without Option (Swiss German and Italian layouts type "@", "#" and brackets with it). Command and
    /// Control make it a shortcut. Arrow and function keys are private-use characters, not symbols.
    static func typesText(modifiers: NSEvent.ModifierFlags, characters: String?) -> Bool {
        guard modifiers.intersection([.command, .control]).isEmpty else { return false }
        let printable = CharacterSet.alphanumerics.union(.punctuationCharacters).union(.symbols)
        return (characters ?? "").unicodeScalars.contains { printable.contains($0) }
    }

    override func keyDown(with event: NSEvent) {
        let plain = event.modifierFlags.intersection([.command, .option, .control, .shift]).isEmpty
        switch event.keyCode {
        case 49 where plain:
            if Self.shouldToggleOnSpace(lastCharacterKeyAt: lastCharacterKeyAt, now: now(), window: typeSelectWindow) {
                lastCharacterKeyAt = nil
                onSpace()
            } else {
                lastCharacterKeyAt = now()
                super.keyDown(with: event)
            }
        case 36, 76: break
        default:
            lastCharacterKeyAt = Self.typesText(modifiers: event.modifierFlags, characters: event.characters) ? now() : nil
            super.keyDown(with: event)
        }
    }

    override func becomeFirstResponder() -> Bool {
        let became = super.becomeFirstResponder()
        if became { onKeyboardFocus(true) }
        return became
    }

    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned { onKeyboardFocus(false) }
        return resigned
    }
}

// MARK: - Row

/// One row: a system checkbox, the folder or notebook symbol, the name (and in the Recent view the
/// folder path under it), and the status in words at the trailing edge, with an optional dot before it.
final class NotebookOutlineCell: NSTableCellView {
    struct Content: Equatable {
        var isFolder: Bool
        var title: String
        var detail: String?
        var state: NSControl.StateValue
        var status: String
        var statusKind: StatusKind?
        var accessibilityLabel: String
        var accessibilityHelp: String
    }

    static let identifier = NSUserInterfaceItemIdentifier("NotebookOutlineCell")

    let checkbox = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    let icon = NSImageView()
    let nameLabel = NSTextField(labelWithString: "")
    let detailLabel = NSTextField(labelWithString: "")
    let statusLabel = NSTextField(labelWithString: "")
    let dot = NSImageView()
    private var shown: Content?

    init() {
        super.init(frame: .zero)
        identifier = Self.identifier
        imageView = icon
        textField = nameLabel

        checkbox.imagePosition = .imageOnly
        checkbox.setContentHuggingPriority(.required, for: .horizontal)

        icon.imageScaling = .scaleProportionallyDown
        icon.symbolConfiguration = NSImage.SymbolConfiguration(textStyle: .body)
        icon.setAccessibilityElement(false)
        icon.setContentHuggingPriority(.required, for: .horizontal)

        nameLabel.font = .preferredFont(forTextStyle: .body)
        nameLabel.lineBreakMode = .byTruncatingTail
        nameLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        detailLabel.font = .preferredFont(forTextStyle: .callout)
        detailLabel.textColor = .secondaryLabelColor
        detailLabel.lineBreakMode = .byTruncatingMiddle
        detailLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let names = NSStackView(views: [nameLabel, detailLabel])
        names.orientation = .vertical
        names.alignment = .leading
        names.spacing = 0
        names.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        names.setHuggingPriority(.defaultLow, for: .horizontal)

        statusLabel.font = .preferredFont(forTextStyle: .callout)
        statusLabel.textColor = .secondaryLabelColor
        statusLabel.alignment = .right
        statusLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        statusLabel.setContentHuggingPriority(.required, for: .horizontal)

        dot.image = NSImage(systemSymbolName: "circle.fill", accessibilityDescription: nil)
        dot.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 7, weight: .regular)
        dot.setAccessibilityElement(false)
        dot.setContentHuggingPriority(.required, for: .horizontal)
        dot.setContentCompressionResistancePriority(.required, for: .horizontal)

        let row = NSStackView()
        row.orientation = .horizontal
        row.alignment = .centerY
        row.spacing = 6
        row.setViews([checkbox, icon, names], in: .leading)
        row.setViews([dot, statusLabel], in: .trailing)
        row.setCustomSpacing(4, after: dot)
        row.setVisibilityPriority(.mustHold, for: statusLabel)
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 2),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -6),
            row.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func show(_ content: Content) {
        // A click steps the checkbox's own state before the model answers, so compare that too.
        guard content != shown || checkbox.state != content.state else { return }
        shown = content
        checkbox.allowsMixedState = content.isFolder
        checkbox.state = content.state
        // The accessibility element of a button is its cell (role AXCheckBox, value 0/1/2); the button
        // view itself is ignored. Set the words on both, so VoiceOver reads them whichever it asks.
        for element in [checkbox, checkbox.cell].compactMap({ $0 as NSAccessibilityProtocol? }) {
            element.setAccessibilityLabel(content.accessibilityLabel)
            element.setAccessibilityHelp(content.accessibilityHelp)
        }
        checkbox.toolTip = content.accessibilityHelp

        icon.image = NSImage(systemSymbolName: content.isFolder ? "folder" : "book.closed", accessibilityDescription: nil)
        icon.contentTintColor = content.isFolder ? Theme.NS.accent : .secondaryLabelColor

        nameLabel.stringValue = content.title
        detailLabel.stringValue = content.detail ?? ""
        detailLabel.isHidden = content.detail == nil

        statusLabel.stringValue = content.status
        switch content.statusKind {
        case .synced?:
            dot.contentTintColor = Theme.NS.success
            dot.isHidden = false
        case .waiting?:
            dot.contentTintColor = Theme.NS.warning
            dot.isHidden = false
        case nil:
            dot.isHidden = true
        }
    }
}
