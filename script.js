process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const fs = require("fs");
const fsp = require("fs").promises;
const path = require("path");
const { PDFDocument } = require("pdf-lib");
const crypto = require("crypto");
require("dotenv").config();

const ORIGIN = process.env.ORIGIN;
const DOC = process.env.DOC;
const SUBFOLDER = process.env.SUBFOLDER;
const OUTPDF = process.env.OUTPDF;
const OUTDIR = process.env.OUTDIR;
const OUTDIRPDF = process.env.OUTDIRPDF;
const MAX_PAGES = parseInt(process.env.MAX_PAGES, 10);

function pageUrl(page, format = "png") {
  const sub = encodeURIComponent(SUBFOLDER);
  return `${ORIGIN}/flowpaper/services/view.php?doc=${DOC}&format=${format}&page=${page}&subfolder=${sub}`;
}

async function fetchImage(page) {
  for (const fmt of ["png", "jpg"]) {
    const url = pageUrl(page, fmt);
    const res = await fetch(url);
    if (!res.ok) continue;
    const buf = Buffer.from(await res.arrayBuffer());
    const ctype = res.headers.get("content-type") || "";
    if (!ctype.includes("image")) continue;
    return { buf, fmt, ctype };
  }
  throw new Error("not found");
}

function sha1(buf) {
  return crypto.createHash("sha1").update(buf).digest("hex");
}

async function main() {
  if (!fs.existsSync(OUTDIRPDF)) await fsp.mkdir(OUTDIRPDF);
  if (!fs.existsSync(OUTDIR)) await fsp.mkdir(OUTDIR);

  const pdf = await PDFDocument.create();
  let page = 1,
    saved = 0,
    repeated = 0,
    lastHash = "";

  while (page <= MAX_PAGES) {
    try {
      const { buf, fmt } = await fetchImage(page);

      if (buf.length < 512) {
        console.log(
          `✖ Page ${page}: tiny image (${buf.length} bytes) -> stop.`
        );
        break;
      }

      const h = sha1(buf);
      if (h === lastHash) {
        repeated++;
        if (repeated >= 3) {
          console.log(`✖ Page ${page}: same as before 3x -> stop.`);
          break;
        }
      } else {
        repeated = 0;
        lastHash = h;
      }

      const filename = path.join(
        OUTDIR,
        `${String(page).padStart(3, "0")}.${fmt}`
      );
      await fsp.writeFile(filename, buf);

      let img;
      if (fmt === "png") img = await pdf.embedPng(buf);
      else img = await pdf.embedJpg(buf);

      const { width, height } = img;
      const p = pdf.addPage([width, height]);
      p.drawImage(img, { x: 0, y: 0, width, height });

      console.log(`✔ Page ${page}`);
      saved++;
      page++;
    } catch (e) {
      console.log(`✖ Page ${page} error: ${e.message} -> stop.`);
      break;
    }
  }

  if (saved === 0) {
    console.error("❌ Không tải được trang nào.");
    process.exit(1);
  }

  const outPath = path.join(OUTDIRPDF, OUTPDF);
  const pdfBytes = await pdf.save();
  await fsp.writeFile(outPath, pdfBytes);
  console.log(`✅ Done: ${outPath} (${saved} trang)`);

  const files = await fsp.readdir(OUTDIR);
  for (const f of files) await fsp.unlink(path.join(OUTDIR, f));
  await fsp.rmdir(OUTDIR);
  console.log("🧹 Xóa ảnh tạm, chỉ giữ PDF trong thư mục", OUTDIRPDF);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
