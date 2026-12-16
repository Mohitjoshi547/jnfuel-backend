const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");

const TEMPLATE_PATH = path.join(
  __dirname,
  "../assets/JN Fuel Authorization Certificate.png",
);

/* =====================================================
   HELPERS
===================================================== */

function cleanText(value) {
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

function formatDate(date) {
  if (!date) return "";

  const parsedDate = new Date(date);

  if (Number.isNaN(parsedDate.getTime())) return "";

  return parsedDate.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function getPlanName(application) {
  const plan = cleanText(application?.businessModel);

  const plans = {
    FDP: "FDP",
    "Mini Pump": "Mini Pump",
    Bowser: "Bowser",
  };

  return plans[plan] || plan || "Delivery Partner";
}

/* =====================================================
   FIT TEXT INSIDE AVAILABLE WIDTH
===================================================== */

function drawFitText(doc, value, options) {
  const {
    x,
    y,
    width,
    fontSize = 22,
    minFontSize = 13,
    color = "#071B45",
    align = "left",
  } = options;

  let size = fontSize;

  doc.font("Helvetica-Bold");

  while (
    size > minFontSize &&
    doc.widthOfString(value, { fontSize: size }) > width
  ) {
    size -= 1;
  }

  doc.font("Helvetica-Bold").fontSize(size).fillColor(color).text(value, x, y, {
    width,
    height: 35,
    align,
    ellipsis: true,
    lineBreak: false,
  });
}

/* =====================================================
   CREATE CERTIFICATE PDF
===================================================== */

async function createCertificatePDF(application, frontendUrl) {
  if (!fs.existsSync(TEMPLATE_PATH)) {
    throw new Error("Certificate template not found: " + TEMPLATE_PATH);
  }

  if (!application?.certificateNumber) {
    throw new Error("Certificate number missing.");
  }

  if (!application?.certificateVerificationToken) {
    throw new Error("Certificate verification token missing.");
  }

  /* ===================================================
     DYNAMIC DATA
  =================================================== */

  const customerName = cleanText(application.applicantName);

  const certificateNumber = cleanText(application.certificateNumber);

  const businessPlan = getPlanName(application);

  const issueDate = formatDate(application.certificateDate || new Date());

  const validUpto = formatDate(application.certificateValidUpto);

  /* ===================================================
     VERIFICATION URL
  =================================================== */

  const baseUrl = (
    frontendUrl ||
    process.env.FRONTEND_URL ||
    "http://localhost:5173"
  ).replace(/\/+$/, "");

  const verificationUrl = `${baseUrl}/verify/${application.certificateVerificationToken}`;

  /* ===================================================
     GENERATE QR CODE
  =================================================== */

  const qrBuffer = await QRCode.toBuffer(verificationUrl, {
    type: "png",
    width: 500,
    margin: 2,
    errorCorrectionLevel: "H",
  });

  /* ===================================================
     PDF SETUP
  =================================================== */

  const doc = new PDFDocument({
    size: [1536, 1024],
    margin: 0,
    autoFirstPage: false,
    compress: true,
  });

  doc.addPage({
    size: [1536, 1024],
    margin: 0,
  });

  /* ===================================================
     ORIGINAL TEMPLATE
  =================================================== */

  doc.image(TEMPLATE_PATH, 0, 0, {
    width: 1536,
    height: 1024,
  });
  // Certificate number box ka background blue
  doc.save();
  doc.rect(1245, 36, 248, 31).fill("#1454df");
  doc.restore();

  /* ===================================================
     1. CERTIFICATE NUMBER
     TOP RIGHT
  =================================================== */

  drawFitText(doc, certificateNumber, {
    x: 1245,
    y: 37,
    width: 245,
    fontSize: 19,
    minFontSize: 13,
    color: "#ffffff",
  });

  /* ===================================================
     2. SELECTED BUSINESS PLAN
     GOLDEN STRIP
  =================================================== */

  drawFitText(doc, businessPlan, {
    x: 450,
    y: 398,
    width: 635,
    fontSize: 42,
    minFontSize: 25,
    color: "#071B45",
    align: "center",
  });

  /* ===================================================
     3. CUSTOMER NAME
     AFTER "THIS IS TO CERTIFY THAT"
  =================================================== */

  drawFitText(doc, customerName, {
    x: 360,
    y: 525,
    width: 420,
    fontSize: 22,
    minFontSize: 13,
    color: "#071B45",
    align: "center",
  });

  /* ===================================================
     4. DYNAMIC PLAN IN AUTHORIZATION SENTENCE

     Template mein FDP printed hai.
     Usko cover karke selected plan print karenge.
  =================================================== */
  /* ===================================================
   4. ONLY REPLACE FDP WORD
=================================================== */

  doc.save();

  // Template ke FDP word ko hi cover karo
  doc.rect(1155, 520, 75, 38).fill("#FFFFFF");

  doc.restore();

  // Selected plan usi jagah print karo
  drawFitText(doc, businessPlan, {
    x: 1155,
    y: 525,
    width: 105,
    fontSize: 22,
    minFontSize: 14,
    color: "#071B45",
  });

  /* ===================================================
     5. ISSUE DATE
  =================================================== */

  drawFitText(doc, issueDate, {
    x: 570,
    y: 690,
    width: 390,
    fontSize: 22,
    minFontSize: 16,
  });

  /* ===================================================
     6. VALID UP TO
  =================================================== */

  drawFitText(doc, validUpto, {
    x: 570,
    y: 746,
    width: 390,
    fontSize: 22,
    minFontSize: 16,
  });

  /* ===================================================
     7. DYNAMIC QR CODE
     BLANK BOX - BOTTOM LEFT
  =================================================== */

  doc.image(qrBuffer, 47, 662, {
    width: 155,
    height: 155,
  });

  /* ===================================================
     PDF BUFFER
  =================================================== */

  return new Promise((resolve, reject) => {
    const chunks = [];

    doc.on("data", (chunk) => {
      chunks.push(chunk);
    });

    doc.on("end", () => {
      try {
        resolve(Buffer.concat(chunks));
      } catch (error) {
        reject(error);
      }
    });

    doc.on("error", (error) => {
      reject(error);
    });

    doc.end();
  });
}

/* =====================================================
   EXPORT
===================================================== */

module.exports = {
  createCertificatePDF,
};
