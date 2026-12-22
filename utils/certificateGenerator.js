const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");

const TEMPLATE_PATH = path.join(
  __dirname,
  "../assets/JN Fuel Authorization Certificate.png",
);

/* =========================================
   HELPERS
========================================= */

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

function getAddress(application) {
  const address = application?.address || {};

  return [
    address.line,
    address.villageTownCity,
    address.district,
    address.state,
    address.pinCode,
  ]
    .filter(Boolean)
    .join(", ");
}

/* =========================================
   BUSINESS PLAN NAME
========================================= */

function getPlanName(application) {
  const plan = cleanText(application?.businessModel);

  const plans = {
    FDP: "FUEL DELIVERY PARTNER",
    "Mini Pump": "MINI PUMP",
    Bowser: "BOWSER",
  };

  return plans[plan] || plan.toUpperCase() || "DELIVERY PARTNER";
}

/* =========================================
   FIT TEXT INSIDE AVAILABLE WIDTH
========================================= */

function drawFitText(doc, value, options = {}) {
  if (!cleanText(value)) return;

  const {
    x,
    y,
    width,
    fontSize = 24,
    minFontSize = 12,
    color = "#071B45",
    align = "left",
    font = "Helvetica-Bold",
  } = options;

  let size = fontSize;

  doc.font(font);

  while (size > minFontSize) {
    doc.fontSize(size);

    if (doc.widthOfString(String(value)) <= width) {
      break;
    }

    size -= 1;
  }

  doc
    .font(font)
    .fontSize(size)
    .fillColor(color)
    .text(String(value), x, y, {
      width,
      height: size + 12,
      align,
      lineBreak: false,
      ellipsis: true,
    });
}

/* =========================================
   CREATE CERTIFICATE PDF
========================================= */

async function createCertificatePDF(application, frontendUrl) {
  if (!fs.existsSync(TEMPLATE_PATH)) {
    throw new Error("Certificate template not found.");
  }

  if (!application) {
    throw new Error("Application data missing.");
  }

  if (!application.certificateNumber) {
    throw new Error("Certificate number missing.");
  }

  if (!application.certificateVerificationToken) {
    throw new Error("Certificate verification token missing.");
  }

  /* =======================================
     DYNAMIC DATABASE DATA
  ======================================= */

  const customerName = cleanText(application.applicantName).toUpperCase();

  const certificateNumber = cleanText(application.certificateNumber);

  const businessPlan = getPlanName(application);

  const authorizedArea = cleanText(
    application.authorizedArea ||
      application.preferredLocation ||
      getAddress(application),
  ).toUpperCase();

  const issueDate = formatDate(application.certificateDate || new Date());

  const validUpto = formatDate(application.certificateValidUpto);

  /* =======================================
     VERIFICATION URL
  ======================================= */

  const baseUrl = (
    frontendUrl ||
    process.env.FRONTEND_URL ||
    "http://localhost:5173"
  ).replace(/\/+$/, "");

  const verificationUrl = `${baseUrl}/verify/${application.certificateVerificationToken}`;

  /* =======================================
     QR CODE
  ======================================= */

  const qrBuffer = await QRCode.toBuffer(verificationUrl, {
    type: "png",
    width: 500,
    margin: 2,
    errorCorrectionLevel: "H",
  });

  /* =======================================
     PDF SETUP
  ======================================= */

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

  // Original certificate background
  doc.image(TEMPLATE_PATH, 0, 0, {
    width: 1536,
    height: 1024,
  });

  /* =======================================
     1. CERTIFICATE NUMBER
     CENTER + BLUE
  ======================================= */

  drawFitText(doc, certificateNumber, {
    x: 1025,
    y: 50,
    width: 240,
    fontSize: 24,
    minFontSize: 13,
    color: "#17179a",
    align: "center",
    bold: true ,
  });

  /* =======================================
     2. CUSTOMER NAME
     SLIGHTLY SMALLER
  ======================================= */

  drawFitText(doc, customerName, {
    x: 410,
    y: 338,
    width: 735,
    fontSize: 29,
    minFontSize: 16,
    color: "#071B45",
    align: "center",
  });

  /* =======================================
     3. BUSINESS MODEL
     CAPITAL LETTERS
  ======================================= */

  drawFitText(doc, businessPlan, {
    x: 265,
    y: 398,
    width: 315,
    fontSize: 29,
    minFontSize: 15,
    color: "#010815",
    align: "center",
  });

  /* =======================================
     4. AUTHORIZED AREA
     CAPITAL + LARGER SIZE
  ======================================= */

  drawFitText(doc, authorizedArea, {
    x: 755,
    y: 398,
    width: 680,
    fontSize: 29,
    minFontSize: 14,
    color: "#071B45",
    align: "center",
  });

  /* =======================================
     5. DATE OF ISSUE
     LARGER SIZE
  ======================================= */

  drawFitText(doc, issueDate, {
    x: 675,
    y: 690,
    width: 390,
    fontSize: 29,
    minFontSize: 17,
    color: "#071B45",
  });

  /* =======================================
     6. VALID UP TO
     LARGER SIZE
  ======================================= */

  drawFitText(doc, validUpto, {
    x: 675,
    y: 754,
    width: 390,
    fontSize: 29,
    minFontSize: 17,
    color: "#071B45",
  });

  /* =======================================
     7. QR CODE
  ======================================= */

  doc.image(qrBuffer, 88, 650, {
    width: 150,
    height: 150,
  });

  /* =======================================
     FINISH PDF
  ======================================= */

  return new Promise((resolve, reject) => {
    const chunks = [];

    doc.on("data", (chunk) => {
      chunks.push(chunk);
    });

    doc.on("end", () => {
      resolve(Buffer.concat(chunks));
    });

    doc.on("error", reject);

    doc.end();
  });
}

/* =========================================
   EXPORT
========================================= */

module.exports = {
  createCertificatePDF,
};
