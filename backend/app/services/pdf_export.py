"""Minimal PDF builder (no external deps) for inventory backups."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any


def _escape(text: str) -> str:
    return (
        str(text)
        .replace("\\", "\\\\")
        .replace("(", "\\(")
        .replace(")", "\\)")
        .replace("\r", " ")
        .replace("\n", " ")
    )


def _line(text: str, max_len: int = 95) -> list[str]:
    text = " ".join(str(text).split())
    if len(text) <= max_len:
        return [text]
    parts: list[str] = []
    while text:
        if len(text) <= max_len:
            parts.append(text)
            break
        cut = text.rfind(" ", 0, max_len)
        if cut < 20:
            cut = max_len
        parts.append(text[:cut].strip())
        text = text[cut:].strip()
    return parts


def build_backup_pdf(
    *,
    user_name: str,
    user_email: str,
    products: list[dict[str, Any]],
    shopping_items: list[dict[str, Any]],
    purchases: list[dict[str, Any]],
    notifications: list[dict[str, Any]],
) -> bytes:
    lines: list[str] = []
    now = datetime.now().strftime("%Y-%m-%d %H:%M")

    lines.append("SMART INVENTORY - DATA BACKUP")
    lines.append("=" * 60)
    lines.append(f"Generated: {now}")
    lines.append(f"Account: {user_name} <{user_email}>")
    lines.append("")
    lines.append(
        "This PDF is a readable backup of your household data. "
        "To restore data into the app later, use Settings > Data > Download restore file (JSON)."
    )
    lines.append("")

    lines.append("INVENTORY PRODUCTS")
    lines.append("-" * 60)
    if not products:
        lines.append("No products.")
    else:
        for i, p in enumerate(products, 1):
            lines.append(
                f"{i}. {p.get('name', '')} | qty {p.get('quantity', '')} {p.get('unit', '')} | "
                f"cat {p.get('category', '')} | expiry {p.get('expiry', '')} | "
                f"price {p.get('price', '')}"
            )
            brand = p.get("brand") or ""
            barcode = p.get("barcode") or ""
            if brand or barcode:
                lines.append(f"   brand: {brand}  barcode: {barcode}")
    lines.append("")

    lines.append("SHOPPING LIST")
    lines.append("-" * 60)
    if not shopping_items:
        lines.append("No shopping items.")
    else:
        for i, s in enumerate(shopping_items, 1):
            status = "bought" if s.get("is_purchased") else "needed"
            lines.append(
                f"{i}. {s.get('product_name', '')} | need {s.get('required_quantity', '')} "
                f"{s.get('unit', '')} | {status}"
            )
    lines.append("")

    lines.append("SPENDING / PURCHASES")
    lines.append("-" * 60)
    if not purchases:
        lines.append("No purchases.")
    else:
        total = 0.0
        for i, p in enumerate(purchases, 1):
            tp = float(p.get("total_price") or 0)
            total += tp
            lines.append(
                f"{i}. {p.get('purchase_date', '')} | {p.get('product_name', '')} | "
                f"{p.get('quantity', '')} {p.get('unit', '')} | total {tp} | "
                f"{p.get('platform') or '-'} | {p.get('bill_reference') or '-'}"
            )
        lines.append(f"Purchase rows total amount: {round(total, 2)}")
    lines.append("")

    lines.append("NOTIFICATIONS (recent)")
    lines.append("-" * 60)
    if not notifications:
        lines.append("No notifications.")
    else:
        for i, n in enumerate(notifications[:50], 1):
            read = "read" if n.get("is_read") else "unread"
            lines.append(
                f"{i}. [{n.get('type', '')}] {n.get('title', '')} ({read})"
            )
            msg = n.get("message") or ""
            for part in _line(msg, 90):
                lines.append(f"   {part}")

    lines.append("")
    lines.append("End of backup.")

    # Build PDF content stream (simple text pages)
    page_width, page_height = 612, 792  # Letter
    left, top, bottom = 40, 750, 40
    line_height = 12
    font_size = 10

    pages_content: list[str] = []
    y = top
    content_lines: list[str] = ["BT", f"/F1 {font_size} Tf", f"1 0 0 1 {left} {y} Tm"]

    def flush_page():
        nonlocal content_lines, y
        content_lines.append("ET")
        pages_content.append("\n".join(content_lines))
        content_lines = ["BT", f"/F1 {font_size} Tf", f"1 0 0 1 {left} {top} Tm"]
        y = top

    for raw in lines:
        for segment in _line(raw, 95) or [""]:
            if y < bottom + line_height:
                flush_page()
            content_lines.append(f"0 -{line_height} Td")
            content_lines.append(f"({_escape(segment)}) Tj")
            y -= line_height

    flush_page()

    # Assemble PDF objects
    objects: list[bytes] = []
    objects.append(b"1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n")

    kids = " ".join(f"{3 + i * 2} 0 R" for i in range(len(pages_content)))
    objects.append(
        f"2 0 obj<< /Type /Pages /Kids [{kids}] /Count {len(pages_content)} >>endobj\n".encode()
    )

    for i, stream in enumerate(pages_content):
        page_obj_num = 3 + i * 2
        content_obj_num = page_obj_num + 1
        page = (
            f"{page_obj_num} 0 obj<< /Type /Page /Parent 2 0 R "
            f"/MediaBox [0 0 {page_width} {page_height}] "
            f"/Contents {content_obj_num} 0 R "
            f"/Resources << /Font << /F1 {3 + len(pages_content) * 2} 0 R >> >> "
            f">>endobj\n"
        )
        stream_bytes = stream.encode("latin-1", errors="replace")
        content = (
            f"{content_obj_num} 0 obj<< /Length {len(stream_bytes)} >>stream\n".encode()
            + stream_bytes
            + b"\nendstream\nendobj\n"
        )
        objects.append(page.encode())
        objects.append(content)

    font_obj_num = 3 + len(pages_content) * 2
    objects.append(
        f"{font_obj_num} 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n".encode()
    )

    # xref
    out = bytearray()
    out.extend(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)

    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n".encode())
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode())
    out.extend(
        f"trailer<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode()
    )
    return bytes(out)
