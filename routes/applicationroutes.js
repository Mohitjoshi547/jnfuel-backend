
const fs = require("fs");
const path = require("path");

const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const fontkit = require("@pdf-lib/fontkit");

async function createAgreementPDF(application) {
  try {
    if (!application) {
      throw new Error("Application data nahi mili.");
    }

    const agreementPath = path.join(
      __dirname,
      "../agreements/JN Fuel Agreement.pdf"
    );

    if (!fs.existsSync(agreementPath)) {
      throw new Error(`Agreement template nahi mili: ${agreementPath}`);
    }

    const existingPdfBytes = fs.readFileSync(agreementPath);

    if (!existingPdfBytes.length) {
      throw new Error("Agreement template file empty hai.");
    }

    const pdfDoc = await PDFDocument.load(existingPdfBytes);
    pdfDoc.registerFontkit(fontkit);

    const pages = pdfDoc.getPages();

    if (!pages.length) {
      throw new Error("Agreement PDF mein koi page nahi mila.");
    }

    const firstPage = pages[0];

    const normalFont = await pdfDoc.embedFont(
      StandardFonts.Helvetica
    );

    const boldFont = await pdfDoc.embedFont(
      StandardFonts.HelveticaBold
    );

    // Signature fonts
    const fontsDirectory = path.join(__dirname, "../fonts");

    const signatureFonts = {
      "signature-1": "signature-1.ttf",
      "signature-2": "signature-2.ttf",
      "signature-3": "signature-3.ttf",
    };

    const applicantSignatureFont =
      application?.agreement?.signatureFont || "signature-1";

    const selectedFontFile =
      signatureFonts[applicantSignatureFont] ||
      signatureFonts["signature-1"];

    const selectedFontPath = path.join(
      fontsDirectory,
      selectedFontFile
    );

    let signatureFont = normalFont;

    const signedBy = String(
      application?.agreement?.signedBy || ""
    ).trim();

    if (signedBy) {
      if (!fs.existsSync(selectedFontPath)) {
        throw new Error(
          `Signature font file nahi mili: ${selectedFontPath}`
        );
      }

      signatureFont = await pdfDoc.embedFont(
        fs.readFileSync(selectedFontPath)
      );
    }

    // MongoDB application details
    const applicantName = String(
      application?.applicantName || ""
    ).trim();

    const fatherName = String(
      application?.fatherName || ""
    ).trim();

    const rawAadhaar = String(
      application?.aadhaarNumber ||
      application?.aadhaar ||
      ""
    ).replace(/\D/g, "");

    const aadhaarNumber = /^\d{12}$/.test(rawAadhaar)
      ? `XXXX-XXXX-${rawAadhaar.slice(-4)}`
      : "";

    const mobile = String(
      application?.mobile || ""
    ).trim();

    const applicationNumber = String(
      application?.applicationNumber || ""
    ).trim();

    // Address from MongoDB
    const address = application?.address || {};

    const addressParts = [
      address.line,
      address.villageTownCity,
      address.district,
      address.state,
      address.pinCode ? `PIN - ${address.pinCode}` : "",
    ].filter(Boolean);

    const fullAddress = addressParts.join(", ");

    // Date
    const today = new Date();

    const day = String(today.getDate()).padStart(2, "0");
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const year = today.getFullYear();

    // Draw text
    const drawText = ({
      text,
      x,
      y,
      size = 8,
      bold = false,
      page = firstPage,
      font,
    }) => {
      if (
        text === undefined ||
        text === null ||
        String(text).trim() === ""
      ) {
        return;
      }

      page.drawText(String(text), {
        x,
        y,
        size,
        font: font || (bold ? boldFont : normalFont),
        color: rgb(0, 0, 0),
      });
    };

    // Calculate text width
    const textWidth = (text, size = 8, bold = false) => {
      return (bold ? boldFont : normalFont)
        .widthOfTextAtSize(String(text), size);
    };

    // Automatically fit text inside available width
    const drawFitText = ({
      text,
      x,
      y,
      maxWidth,
      size = 8,
      minSize = 5,
      bold = true,
      page = firstPage,
    }) => {
      if (
        text === undefined ||
        text === null ||
        String(text).trim() === ""
      ) {
        return;
      }

      let currentSize = size;

      while (
        currentSize > minSize &&
        textWidth(text, currentSize, bold) > maxWidth
      ) {
        currentSize -= 0.5;
      }

      drawText({
        text,
        x,
        y,
        size: currentSize,
        bold,
        page,
      });
    };

    // Wrap long address into multiple lines
    const wrapText = (text, maxWidth, size) => {
      if (!text) return [];

      const words = String(text).split(/\s+/);
      const lines = [];

      let currentLine = "";

      for (const word of words) {
        const testLine = currentLine
          ? `${currentLine} ${word}`
          : word;

        if (textWidth(testLine, size, true) <= maxWidth) {
          currentLine = testLine;
        } else {
          if (currentLine) {
            lines.push(currentLine);
          }

          currentLine = word;
        }
      }

      if (currentLine) {
        lines.push(currentLine);
      }

      return lines;
    };

    // =====================================
    // FIRST PAGE - COMPANY DETAILS
    // =====================================

    // Company CIN
    drawFitText({
      text: "U47990AS2026PTC031476",
      x: 340,
      y: 676,
      maxWidth: 115,
      size: 7,
      minSize: 5.5,
      bold: true,
    });

    // Agreement date
    drawText({
      text: day,
      x: 430,
      y: 765,
      size: 8,
    });

    drawText({
      text: "/",
      x: 438,
      y: 765,
      size: 8,
    });

    drawText({
      text: month,
      x: 440,
      y: 765,
      size: 8,
    });

    drawText({
      text: `${day}/${month}/${year}`,
      x: 185,
      y: 738,
      size: 8,
    });

    // =====================================
    // APPLICANT DETAILS
    // =====================================

    drawFitText({
      text: applicantName,
      x: 155,
      y: 560,
      maxWidth: 125,
      size: 9,
      minSize: 6,
      bold: true,
    });

    drawFitText({
      text: aadhaarNumber,
      x: 55,
      y: 557,
      maxWidth: 105,
      size: 8,
      minSize: 5,
      bold: true,
    });

    drawFitText({
      text: fatherName,
      x: 75,
      y: 545,
      maxWidth: 105,
      size: 8,
      minSize: 5,
      bold: true,
    });

    // Address
    if (fullAddress) {
      const addressFontSize = 7;
      const addressLines = wrapText(
        fullAddress,
        525,
        addressFontSize
      );

      let addressY = 535;

      for (const line of addressLines) {
        if (addressY < 495) break;

        drawText({
          text: line,
          x: 90,
          y: addressY,
          size: addressFontSize,
          bold: true,
        });

        addressY -= 10;
      }
    }

    // =====================================
    // APPLICATION DETAILS
    // =====================================

    if (applicationNumber) {
      drawFitText({
        text: `Application No: ${applicationNumber}`,
        x: 45,
        y: 25,
        maxWidth: 220,
        size: 7,
        minSize: 5,
        bold: true,
      });
    }

    if (mobile) {
      drawFitText({
        text: `Mobile: ${mobile}`,
        x: 420,
        y: 25,
        maxWidth: 140,
        size: 7,
        minSize: 5,
        bold: true,
      });
    }

    // =====================================
    // CUSTOMER SIGNATURE ON EVERY PAGE
    // BOTTOM-RIGHT CORNER
    // =====================================

    if (signedBy) {
      const signatureSize = 24;
      const signatureMarginRight = 35;
      const signatureMarginBottom = 35;

      for (const page of pages) {
        const pageWidth = page.getWidth();
        const pageHeight = page.getHeight();

        const maxWidth = Math.min(
          220,
          pageWidth - 70
        );

        const originalWidth =
          signatureFont.widthOfTextAtSize(
            signedBy,
            signatureSize
          );

        const finalSize =
          originalWidth > maxWidth
            ? signatureSize * (maxWidth / originalWidth)
            : signatureSize;

        const finalWidth =
          signatureFont.widthOfTextAtSize(
            signedBy,
            finalSize
          );

        page.drawText(signedBy, {
          x: pageWidth - finalWidth - signatureMarginRight,
          y: Math.min(
            signatureMarginBottom,
            pageHeight - 60
          ),
          size: finalSize,
          font: signatureFont,
          color: rgb(0, 0, 0),
        });
      }
    }

    // =====================================
    // SAVE FINAL PDF
    // =====================================

    const finalPdfBytes = await pdfDoc.save();
    const pdfBuffer = Buffer.from(finalPdfBytes);

    if (
      !pdfBuffer.length ||
      pdfBuffer.subarray(0, 5).toString() !== "%PDF-"
    ) {
      throw new Error(
        "Generated agreement PDF valid nahi hai."
      );
    }

    console.log(
      "Agreement PDF generated successfully:",
      applicationNumber,
      "Pages:",
      pages.length
    );

    return pdfBuffer;

  } catch (error) {
    console.error(
      "Agreement PDF generation error:",
      error.message
    );

    throw error;
  }
}

module.exports = { createAgreementPDF };
