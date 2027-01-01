using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

// Read a small text excerpt directly from package parts. Never extract files,
// follow document relationships, start Office or evaluate formulas.
internal static class DesktopDocumentPreview {
    const int MaxPart = 2 * 1024 * 1024;

    internal static string Read(string file) {
        try {
            string ext = Path.GetExtension(file).ToLowerInvariant();
            if (ext != ".docx" && ext != ".pptx" && ext != ".xlsx" && ext != ".hwpx") return "";
            using (var stream = File.OpenRead(file)) {
                if (stream.Length > 32 * 1024 * 1024) return "";
                using (var archive = new ZipArchive(stream, ZipArchiveMode.Read)) {
                    IEnumerable<string> lines;
                    if (ext == ".xlsx") {
                        var shared = Elements(archive.GetEntry("xl/sharedStrings.xml"), "si")
                            .Take(20000).Select(TextRuns).ToArray();
                        var sheet = FirstPart(archive, "xl/worksheets/sheet");
                        lines = Elements(sheet, "row")
                            .Where(row => (string)row.Attribute("hidden") != "1" && (string)row.Attribute("hidden") != "true")
                            .Select(row => string.Join("   ", row.Elements().Where(c => c.Name.LocalName == "c")
                                .Take(12).Select(c => Cell(c, shared))));
                    } else {
                        var part = ext == ".pptx" ? FirstPart(archive, "ppt/slides/slide")
                            : archive.GetEntry(ext == ".docx" ? "word/document.xml" : "Contents/section0.xml");
                        lines = Elements(part, "p").Select(TextRuns);
                    }
                    string text = string.Join("\n", lines.Select(s => s.Trim().Replace('\r',' ').Replace('\n',' '))
                        .Where(s => s.Length > 0).Take(6));
                    if (text.Length <= 600) return text;
                    return text.Substring(0, char.IsHighSurrogate(text[598]) ? 598 : 599) + "…";
                }
            }
        } catch (Exception) {
            // A missing, encrypted, locked or corrupt document still gets its file card.
            return "";
        }
    }

    // A slide or sheet numbered 1 may have been deleted.
    static ZipArchiveEntry FirstPart(ZipArchive archive, string prefix) {
        return archive.GetEntry(prefix + "1.xml") ?? archive.Entries
            .Where(e => e.FullName.StartsWith(prefix, StringComparison.Ordinal) &&
                Regex.IsMatch(e.FullName.Substring(prefix.Length), @"^[0-9]+\.xml\z"))
            .OrderBy(e => e.FullName.Length).ThenBy(e => e.FullName, StringComparer.Ordinal).FirstOrDefault();
    }

    static IEnumerable<XElement> Elements(ZipArchiveEntry part, string name) {
        if (part == null || part.Length > MaxPart) yield break;
        var settings = new XmlReaderSettings {
            DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = MaxPart
        };
        using (var stream = part.Open())
        using (var xml = XmlReader.Create(stream, settings)) {
            while (xml.Read()) {
                if (xml.NodeType != XmlNodeType.Element || xml.LocalName != name) continue;
                using (var subtree = xml.ReadSubtree()) {
                    yield return XElement.Load(subtree, LoadOptions.PreserveWhitespace);
                }
            }
        }
    }

    static string TextRuns(XElement item) {
        // Each text node contributes at most once, even in malformed nested runs.
        return string.Concat(item.DescendantNodes().OfType<XText>()
            .Where(t => t.Parent.Name.LocalName == "t").Select(t => t.Value));
    }

    static string Cell(XElement cell, string[] shared) {
        var type = (string)cell.Attribute("t");
        if (type == "inlineStr") return TextRuns(cell);
        string value = (string)cell.Elements().FirstOrDefault(v => v.Name.LocalName == "v") ?? "";
        if (type != "s") return value;
        int index;
        return int.TryParse(value, out index) && index >= 0 && index < shared.Length ? shared[index] : "";
    }
}

