const express = require("express");
const crypto = require("crypto");
const QRCode = require("qrcode");
const multer = require("multer");
const cloudinary = require("cloudinary").v2;
const { Readable } = require("stream");

const Application = require("../models/Application");
const Customer = require("../models/Customer");

const { createCertificatePDF } = require("../utils/certificateGenerator");
const { createAgreementPDF } = require("../utils/AgreementGenerator");

const {
  requireAdmin,
  requireCustomer,
} = require("../middleware/authMiddleware");

const router = express.Router();

/* =====================================================
   CLOUDINARY PHOTO UPLOAD CONFIGURATION
===================================================== */

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith("image/")) {
      return cb(new Error("Please upload a valid image."));
    }

    cb(null, true);
  },
});

/* Upload applicant photo to Cloudinary */

function uploadApplicantPhoto(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "jnfuel/applicant-photos",
        resource_type: "image",
      },
      (error, result) => {
        if (error) {
          return reject(error);
        }

        resolve(result);
      },
    );

    Readable.from(buffer).pipe(stream);
  });
}

/* =====================================================
   APPLICATION STATUSES
===================================================== */

const APPLICATION_STATUSES = [
  "Draft",
  "Submitted",
  "Under Review",
  "Documents Pending",
  "Payment Pending",
  "Field Verification Pending",
  "Approved",
  "Rejected",
  "Agreement Pending",
  "Certificate Issued",
  "Completed",
];

/* =====================================================
   HELPERS
===================================================== */

function generateApplicationNumber() {
  return `JNF-${Date.now()}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;
}

function generateCertificateNumber() {
  return `JNF-CERT-${new Date().getFullYear()}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;
}

function generateLicenseNumber() {
  return `JNF-DP-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

/* =====================================================
   ISSUE CERTIFICATE
===================================================== */

async function issueCertificate(application) {
  if (
    application.certificateStatus === "Issued" &&
    application.certificateNumber
  ) {
    return application;
  }

  const certificateDate = new Date();

  const certificateValidUpto = new Date(certificateDate);

  certificateValidUpto.setFullYear(certificateValidUpto.getFullYear() + 1);

  const verificationToken = crypto.randomUUID();

  const frontendUrl = (
    process.env.FRONTEND_URL || "http://localhost:5173"
  ).replace(/\/+$/, "");

  const verificationUrl = `${frontendUrl}/verify/${verificationToken}`;

  const certificateQrCode = await QRCode.toDataURL(verificationUrl, {
    width: 500,
    margin: 2,
    errorCorrectionLevel: "H",
  });

  application.certificateNumber = generateCertificateNumber();
  application.licenseNumber = generateLicenseNumber();
  application.certificateDate = certificateDate;
  application.certificateValidUpto = certificateValidUpto;
  application.certificateVerificationToken = verificationToken;
  application.certificateQrCode = certificateQrCode;
  application.certificateStatus = "Issued";

  await application.save();

  return application;
}

/* =====================================================
   CUSTOMER
   CREATE APPLICATION WITH PHOTO UPLOAD
===================================================== */

router.post(
  "/",
  requireCustomer,
  upload.single("applicantPhoto"),
  async (req, res) => {
    let createdApplication = null;
    let uploadedPhoto = null;

    try {
      const customer = req.customer;

      if (customer.applicationNumber) {
        return res.status(409).json({
          success: false,
          message: "Aapki application pehle se submit ho chuki hai.",
          applicationNumber: customer.applicationNumber,
        });
      }

      const {
        applicantName,
        fatherName,
        dateOfBirth,
        gender,
        mobile,
        aadhaarNumber,
        email,
        businessName,
        vehicleNumber,
        businessModel,
        preferredLocation,
        remarks,
      } = req.body;

      /* Parse multipart address */

      let address;

      try {
        address =
          typeof req.body.address === "string"
            ? JSON.parse(req.body.address)
            : req.body.address;
      } catch {
        return res.status(400).json({
          success: false,
          message: "Address details invalid hain.",
        });
      }

      /* Required fields validation */

      if (
        !applicantName ||
        !fatherName ||
        !dateOfBirth ||
        !gender ||
        !mobile ||
        !businessModel ||
        !address?.line ||
        !address?.district ||
        !address?.state ||
        !address?.pinCode
      ) {
        return res.status(400).json({
          success: false,
          message: "Please saare required fields fill karein.",
        });
      }

      /* Aadhaar validation */

      const cleanAadhaar = String(aadhaarNumber || "").replace(/\D/g, "");

      if (!/^\d{12}$/.test(cleanAadhaar)) {
        return res.status(400).json({
          success: false,
          message: "Please valid 12-digit Aadhaar number enter karein.",
        });
      }

      /* Business model validation */

      const allowedBusinessModels = ["FDP", "Mini Pump", "Bowser"];

      if (!allowedBusinessModels.includes(businessModel)) {
        return res.status(400).json({
          success: false,
          message: "Please valid business plan select karein.",
        });
      }

      /* Upload applicant photo if provided */

      if (req.file) {
        uploadedPhoto = await uploadApplicantPhoto(req.file.buffer);
      }

      const applicationNumber = generateApplicationNumber();

      /* Create application */

      createdApplication = await Application.create({
        applicationNumber,

        applicantName: String(applicantName).trim(),

        fatherName: String(fatherName).trim(),

        dateOfBirth: String(dateOfBirth),

        gender: String(gender).trim(),

        mobile: String(mobile).trim(),

        aadhaarNumber: cleanAadhaar,

        email: email ? String(email).trim().toLowerCase() : "",

        businessName: businessName ? String(businessName).trim() : "",

        vehicleNumber: String(vehicleNumber || "")
          .trim()
          .toUpperCase(),

        applicantPhoto: {
          url: uploadedPhoto?.secure_url || "",
          publicId: uploadedPhoto?.public_id || "",
        },

        businessModel,

        preferredLocation: preferredLocation
          ? String(preferredLocation).trim()
          : "",

        address: {
          line: String(address.line).trim(),

          villageTownCity: address.villageTownCity
            ? String(address.villageTownCity).trim()
            : "",

          district: String(address.district).trim(),

          state: String(address.state).trim(),

          pinCode: String(address.pinCode).trim(),
        },

        remarks: remarks ? String(remarks).trim() : "",

        status: "Submitted",
      });

      /* Link application with customer */

      const linkedCustomer = await Customer.findOneAndUpdate(
        {
          _id: customer._id,
          role: "customer",
          active: true,
          applicationNumber: {
            $in: ["", null],
          },
        },
        {
          $set: {
            applicationNumber,
          },
        },
        {
          returnDocument: "after",
          new: true,
        },
      );

      if (!linkedCustomer) {
        await Application.deleteOne({
          _id: createdApplication._id,
        });

        createdApplication = null;

        if (uploadedPhoto?.public_id) {
          await cloudinary.uploader.destroy(uploadedPhoto.public_id);
          uploadedPhoto = null;
        }

        return res.status(409).json({
          success: false,
          message: "Application already linked hai. Page refresh karein.",
        });
      }

      const applicationResponse = createdApplication.toObject();

      delete applicationResponse.aadhaarNumber;

      return res.status(201).json({
        success: true,
        message: "Application successfully submit ho gayi.",
        application: applicationResponse,
      });
    } catch (error) {
      console.error("Create application error:", error);

      /* Cleanup application if customer was not linked */

      if (createdApplication) {
        try {
          const linked = await Customer.exists({
            _id: req.customer._id,
            applicationNumber: createdApplication.applicationNumber,
          });

          if (!linked) {
            await Application.deleteOne({
              _id: createdApplication._id,
            });
          }
        } catch (cleanupError) {
          console.error("Application cleanup error:", cleanupError);
        }
      }

      /* Cleanup uploaded Cloudinary photo */

      if (uploadedPhoto?.public_id) {
        try {
          await cloudinary.uploader.destroy(uploadedPhoto.public_id);
        } catch (cleanupError) {
          console.error("Cloudinary cleanup error:", cleanupError);
        }
      }

      return res.status(500).json({
        success: false,
        message: "Application submit nahi ho saki.",
      });
    }
  },
);

/* =====================================================
   CUSTOMER
   GET OWN APPLICATION
===================================================== */

router.get("/number/:applicationNumber", requireCustomer, async (req, res) => {
  try {
    if (req.customer.applicationNumber !== req.params.applicationNumber) {
      return res.status(403).json({
        success: false,
        message: "Aapko is application ka access nahi hai.",
      });
    }

    const application = await Application.findOne({
      applicationNumber: req.params.applicationNumber,
    }).select("+aadhaarNumber");

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application nahi mili.",
      });
    }

    const applicationResponse = application.toObject();

    const aadhaar = String(applicationResponse.aadhaarNumber || "");

    applicationResponse.aadhaarNumber = /^\d{12}$/.test(aadhaar)
      ? `XXXX-XXXX-${aadhaar.slice(-4)}`
      : "";

    return res.json({
      success: true,
      application: applicationResponse,
    });
  } catch (error) {
    console.error("Get customer application error:", error);

    return res.status(500).json({
      success: false,
      message: "Application load nahi ho saki.",
    });
  }
});

/* =====================================================
   CUSTOMER
   PAYMENT
===================================================== */

router.post("/:id/payment", requireCustomer, async (req, res) => {
  try {
    const { paymentTransactionId, paymentDate, paymentScreenshot } = req.body;

    const application = await Application.findById(req.params.id);

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application nahi mili.",
      });
    }

    if (application.applicationNumber !== req.customer.applicationNumber) {
      return res.status(403).json({
        success: false,
        message: "Aapko is application ka access nahi hai.",
      });
    }

    if (!paymentTransactionId) {
      return res.status(400).json({
        success: false,
        message: "Payment Transaction ID / UTR required hai.",
      });
    }

    if (!paymentDate) {
      return res.status(400).json({
        success: false,
        message: "Payment date required hai.",
      });
    }

    if (!paymentScreenshot) {
      return res.status(400).json({
        success: false,
        message: "Payment screenshot required hai.",
      });
    }

    const paymentAmounts = {
      FDP: 25000,
      "Mini Pump": 30000,
      Bowser: 50000,
    };

    const amount = paymentAmounts[application.businessModel];

    if (!amount) {
      return res.status(400).json({
        success: false,
        message: "Invalid business plan.",
      });
    }

    application.paymentAmount = amount;
    application.paymentPlan = application.businessModel;
    application.paymentTransactionId = String(paymentTransactionId).trim();
    application.paymentDate = paymentDate;
    application.paymentScreenshot = String(paymentScreenshot).trim();
    application.paymentStatus = "Submitted";
    application.status = "Under Review";

    await application.save();

    return res.json({
      success: true,
      message: "Payment details successfully submit ho gayi hain.",
      application,
    });
  } catch (error) {
    console.error("Customer payment submit error:", error);

    return res.status(500).json({
      success: false,
      message: "Payment submit nahi ho saka.",
    });
  }
});

/* =====================================================
   ADMIN
   GET ALL APPLICATIONS
===================================================== */

router.get("/", requireAdmin, async (req, res) => {
  try {
    const applications = await Application.find().sort({
      createdAt: -1,
    });

    return res.json({
      success: true,
      applications,
    });
  } catch (error) {
    console.error("Get applications error:", error);

    return res.status(500).json({
      success: false,
      message: "Applications load nahi ho sakin.",
    });
  }
});
/* =====================================================
   ADMIN
   UPDATE APPLICATION STATUS
===================================================== */

router.patch("/:id/status", requireAdmin, async (req, res) => {
  try {
    const { status, newStatus } = req.body || {};
    const updatedStatus = status || newStatus;

    if (!updatedStatus) {
      return res.status(400).json({
        success: false,
        message: "Application status required hai.",
      });
    }

    if (!APPLICATION_STATUSES.includes(updatedStatus)) {
      return res.status(400).json({
        success: false,
        message: "Invalid application status.",
      });
    }

    const application = await Application.findById(req.params.id);

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application nahi mili.",
      });
    }

    application.status = updatedStatus;

    // Approved hone par certificate issue karo
    if (updatedStatus === "Approved") {
      await issueCertificate(application);
    } else {
      await application.save();
    }

    return res.json({
      success: true,
      message: `Application status ${updatedStatus} ho gaya.`,
      application,
    });
  } catch (error) {
    console.error("Status Update Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Application status update nahi ho saka.",
    });
  }
});
/* =====================================================
   ADMIN
   EDIT COMPLETE APPLICATION DETAILS
===================================================== */

router.patch(
  "/:id/edit",
  requireAdmin,
  upload.single("applicantPhoto"),
  async (req, res) => {
    let uploadedPhoto = null;

    try {
      const application = await Application.findById(req.params.id).select(
        "+aadhaarNumber",
      );

      if (!application) {
        return res.status(404).json({
          success: false,
          message: "Application nahi mili.",
        });
      }

      const body = req.body;

      const stringFields = [
        "applicantName",
        "fatherName",
        "dateOfBirth",
        "gender",
        "mobile",
        "email",
        "businessName",
        "vehicleNumber",
        "preferredLocation",
        "remarks",
      ];

      for (const field of stringFields) {
        if (body[field] !== undefined) {
          application[field] =
            field === "vehicleNumber"
              ? String(body[field]).trim().toUpperCase()
              : String(body[field]).trim();
        }
      }

      if (!application.applicantName || !application.mobile) {
        return res.status(400).json({
          success: false,
          message: "Applicant name aur mobile required hain.",
        });
      }

      if (body.aadhaarNumber !== undefined) {
        const aadhaar = String(body.aadhaarNumber).replace(/\D/g, "");

        if (aadhaar && !/^\d{12}$/.test(aadhaar)) {
          return res.status(400).json({
            success: false,
            message: "Aadhaar number exactly 12 digits ka hona chahiye.",
          });
        }

        application.aadhaarNumber = aadhaar;
      }

      if (body.email !== undefined) {
        application.email = String(body.email).trim().toLowerCase();
      }

      if (body.businessModel !== undefined) {
        const allowedModels = ["FDP", "Mini Pump", "Bowser", ""];

        if (!allowedModels.includes(body.businessModel)) {
          return res.status(400).json({
            success: false,
            message: "Invalid business model.",
          });
        }

        application.businessModel = body.businessModel;
      }

      // Address update
      let address = body.address;

      if (typeof address === "string") {
        try {
          address = JSON.parse(address);
        } catch {
          return res.status(400).json({
            success: false,
            message: "Address details invalid hain.",
          });
        }
      }

      if (address && typeof address === "object") {
        const addressFields = [
          "line",
          "villageTownCity",
          "district",
          "state",
          "pinCode",
        ];

        for (const field of addressFields) {
          if (address[field] !== undefined) {
            application.address[field] = String(address[field] || "").trim();
          }
        }
      }

      // Payment update
      if (body.payment && typeof body.payment === "object") {
        const paymentStringFields = [
          "transactionId",
          "paymentMethod",
          "screenshot",
          "rejectionReason",
        ];

        for (const field of paymentStringFields) {
          if (body.payment[field] !== undefined) {
            application.payment[field] = String(
              body.payment[field] || "",
            ).trim();
          }
        }

        if (body.payment.amount !== undefined) {
          const amount = Number(body.payment.amount);

          if (!Number.isFinite(amount) || amount < 0) {
            return res.status(400).json({
              success: false,
              message: "Valid payment amount enter karein.",
            });
          }

          application.payment.amount = amount;
        }

        if (body.payment.paymentDate !== undefined) {
          const date = body.payment.paymentDate
            ? new Date(body.payment.paymentDate)
            : null;

          if (date && Number.isNaN(date.getTime())) {
            return res.status(400).json({
              success: false,
              message: "Invalid payment date.",
            });
          }

          application.payment.paymentDate = date;
        }
      }

      // Status update
      const statusFields = {
        status: APPLICATION_STATUSES,

        paymentStatus: ["Pending", "Submitted", "Verified", "Rejected"],

        documentStatus: [
          "Pending",
          "Under Verification",
          "Verified",
          "Rejected",
        ],

        fieldVerificationStatus: [
          "Pending",
          "Scheduled",
          "Completed",
          "Rejected",
        ],
      };

      for (const [field, allowedValues] of Object.entries(statusFields)) {
        if (body[field] !== undefined) {
          if (!allowedValues.includes(body[field])) {
            return res.status(400).json({
              success: false,
              message: `Invalid ${field}.`,
            });
          }

          application[field] = body[field];
        }
      }

      // Upload new photo only if admin selected one
      if (req.file) {
        uploadedPhoto = await uploadApplicantPhoto(req.file.buffer);

        application.applicantPhoto = {
          url: uploadedPhoto.secure_url,
          publicId: uploadedPhoto.public_id,
        };
      }

      // Save updated application
      await application.save();

      // Delete old Cloudinary photo after successful save
      if (uploadedPhoto?.public_id) {
        const oldPublicId = application.$locals?.oldPhotoPublicId;

        // Old photo is handled below using the saved previous value.
      }

      const response = application.toObject();
      delete response.aadhaarNumber;

      return res.json({
        success: true,
        message: "Application details successfully update ho gayi hain.",
        application: response,
      });
    } catch (error) {
      console.error("Edit application error:", error);

      // If database update fails, remove newly uploaded photo
      if (uploadedPhoto?.public_id) {
        try {
          await cloudinary.uploader.destroy(uploadedPhoto.public_id);
        } catch (cleanupError) {
          console.error("New photo cleanup error:", cleanupError);
        }
      }

      return res.status(500).json({
        success: false,
        message: "Application details update nahi ho sakin.",
      });
    }
  },
);

/* =====================================================
   ADMIN
   GENERATE AGREEMENT WITH SECURE SIGNING LINK
===================================================== */

router.post("/:id/agreement/send", requireAdmin, async (req, res) => {
  try {
    const application = await Application.findById(req.params.id).select(
      "+aadhaarNumber",
    );

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application nahi mili.",
      });
    }

    if (!application.applicantName || !application.mobile) {
      return res.status(400).json({
        success: false,
        message: "Customer details incomplete hain.",
      });
    }

    await createAgreementPDF(application);

    const signingToken = crypto.randomBytes(32).toString("hex");

    const signingTokenHash = crypto
      .createHash("sha256")
      .update(signingToken)
      .digest("hex");

    const signingTokenExpiresAt = new Date(
      Date.now() + 7 * 24 * 60 * 60 * 1000,
    );

    const frontendUrl = (
      process.env.FRONTEND_URL || "http://localhost:5173"
    ).replace(/\/+$/, "");

    const signingUrl = `${frontendUrl}/sign-agreement/${signingToken}`;

    application.signingTokenHash = signingTokenHash;
    application.signingTokenExpiresAt = signingTokenExpiresAt;
    application.signingTokenUsedAt = null;

    if (!application.agreement) {
      application.agreement = {};
    }

    application.agreement.sentAt = new Date();
    application.agreementStatus = "Sent";
    application.status = "Agreement Pending";

    await application.save();

    return res.json({
      success: true,
      message: "Agreement successfully generate ho gaya.",
      agreementAvailable: true,
      signingUrl,
      application,
    });
  } catch (error) {
    console.error("Generate agreement error:", error);

    return res.status(500).json({
      success: false,
      message: "Agreement generate nahi ho saka.",
    });
  }
});

/* =====================================================
   CUSTOMER
   VIEW AGREEMENT PDF
===================================================== */

router.get("/:id/agreement", requireCustomer, async (req, res) => {
  try {
    const application = await Application.findById(req.params.id).select(
      "+aadhaarNumber",
    );

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application nahi mili.",
      });
    }

    if (application.applicationNumber !== req.customer.applicationNumber) {
      return res.status(403).json({
        success: false,
        message: "Aapko is application ka access nahi hai.",
      });
    }

    if (
      !["Sent", "Signed", "Completed"].includes(application.agreementStatus)
    ) {
      return res.status(404).json({
        success: false,
        message: "Agreement abhi available nahi hai.",
      });
    }

    const pdf = await createAgreementPDF(application);

    if (!pdf || !Buffer.isBuffer(pdf) || pdf.length === 0) {
      throw new Error("Agreement PDF empty hai ya generate nahi hui.");
    }

    const safeApplicationNumber = String(application.applicationNumber).replace(
      /[^a-zA-Z0-9-_]/g,
      "_",
    );

    res.setHeader("Content-Type", "application/pdf");

    res.setHeader(
      "Content-Disposition",
      `inline; filename="Agreement-${safeApplicationNumber}.pdf"`,
    );

    return res.send(pdf);
  } catch (error) {
    console.error("Customer agreement PDF error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Agreement PDF load nahi ho saka.",
    });
  }
});

/* =====================================================
   CUSTOMER
   SIGN AGREEMENT
===================================================== */

router.post("/:id/agreement/sign", requireCustomer, async (req, res) => {
  try {
    const { signedBy, signatureFont } = req.body;

    const application = await Application.findById(req.params.id);

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application nahi mili.",
      });
    }

    if (application.applicationNumber !== req.customer.applicationNumber) {
      return res.status(403).json({
        success: false,
        message: "Aapko is application ka access nahi hai.",
      });
    }

    if (application.agreementStatus !== "Sent") {
      return res.status(400).json({
        success: false,
        message: "Agreement abhi signing ke liye available nahi hai.",
      });
    }

    if (!signedBy || !String(signedBy).trim()) {
      return res.status(400).json({
        success: false,
        message: "Signer name required hai.",
      });
    }

    const allowedSignatureFonts = ["signature-1", "signature-2", "signature-3"];

    if (!allowedSignatureFonts.includes(signatureFont)) {
      return res.status(400).json({
        success: false,
        message: "Please valid signature style select karein.",
      });
    }

    if (!application.agreement) {
      application.agreement = {};
    }

    application.agreement.signedBy = String(signedBy).trim();
    application.agreement.signatureFont = signatureFont;
    application.agreement.signedAt = new Date();

    application.agreementStatus = "Signed";
    application.status = "Agreement Pending";

    await application.save();

    return res.json({
      success: true,
      message: "Agreement successfully sign ho gaya.",
      application,
    });
  } catch (error) {
    console.error("Sign agreement error:", error);

    return res.status(500).json({
      success: false,
      message: "Agreement sign nahi ho saka.",
    });
  }
});

/* =====================================================
   PUBLIC AGREEMENT LINK HELPER
===================================================== */

function getApplicationFromSigningToken(token) {
  if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
    return null;
  }

  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

  return {
    signingTokenHash: tokenHash,
    signingTokenExpiresAt: {
      $gt: new Date(),
    },
    signingTokenUsedAt: null,
    agreementStatus: "Sent",
  };
}

/* =====================================================
   PUBLIC
   GET AGREEMENT DETAILS USING SECURE TOKEN
===================================================== */

router.get("/agreement-link/:token", async (req, res) => {
  try {
    const filter = getApplicationFromSigningToken(req.params.token);

    if (!filter) {
      return res.status(400).json({
        success: false,
        message: "Agreement link invalid hai.",
      });
    }

    const application = await Application.findOne(filter).select(
      "applicantName applicationNumber businessName agreementStatus signingTokenHash signingTokenExpiresAt signingTokenUsedAt",
    );

    if (!application) {
      return res.status(410).json({
        success: false,
        message:
          "Agreement link expire ho gaya hai ya pehle hi use ho chuka hai.",
      });
    }

    return res.json({
      success: true,
      application: {
        applicantName: application.applicantName,
        applicationNumber: application.applicationNumber,
        businessName: application.businessName,
      },
    });
  } catch (error) {
    console.error("Public agreement details error:", error);

    return res.status(500).json({
      success: false,
      message: "Agreement details load nahi ho sakin.",
    });
  }
});

/* =====================================================
   PUBLIC
   VIEW AGREEMENT PDF USING SECURE TOKEN
===================================================== */

router.get("/agreement-link/:token/pdf", async (req, res) => {
  try {
    const filter = getApplicationFromSigningToken(req.params.token);

    if (!filter) {
      return res.status(400).json({
        success: false,
        message: "Agreement link invalid hai.",
      });
    }

    const application =
      await Application.findOne(filter).select("+aadhaarNumber");

    if (!application) {
      return res.status(410).json({
        success: false,
        message: "Agreement link expire ho gaya hai ya use ho chuka hai.",
      });
    }

    const pdf = await createAgreementPDF(application);

    if (!pdf || !Buffer.isBuffer(pdf) || pdf.length === 0) {
      throw new Error("Agreement PDF generate nahi hui.");
    }

    const safeNumber = String(
      application.applicationNumber || "Agreement",
    ).replace(/[^a-zA-Z0-9_-]/g, "_");

    res.setHeader("Content-Type", "application/pdf");

    res.setHeader(
      "Content-Disposition",
      `inline; filename="Agreement-${safeNumber}.pdf"`,
    );

    res.setHeader("Cache-Control", "no-store");

    return res.send(pdf);
  } catch (error) {
    console.error("Public agreement PDF error:", error);

    return res.status(500).json({
      success: false,
      message: "Agreement PDF load nahi ho saki.",
    });
  }
});

/* =====================================================
   PUBLIC
   SIGN AGREEMENT USING SECURE TOKEN
===================================================== */

router.post("/agreement-link/:token/sign", async (req, res) => {
  try {
    const token = req.params.token;
    const { signedBy, signatureFont } = req.body;

    if (!token || !/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(400).json({
        success: false,
        message: "Agreement link invalid hai.",
      });
    }

    if (!signedBy || !String(signedBy).trim()) {
      return res.status(400).json({
        success: false,
        message: "Apna poora naam enter karein.",
      });
    }

    if (String(signedBy).trim().length > 100) {
      return res.status(400).json({
        success: false,
        message: "Naam 100 characters se chhota hona chahiye.",
      });
    }

    const allowedSignatureFonts = ["signature-1", "signature-2", "signature-3"];

    if (!allowedSignatureFonts.includes(signatureFont)) {
      return res.status(400).json({
        success: false,
        message: "Valid signature style select karein.",
      });
    }

    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

    const application = await Application.findOneAndUpdate(
      {
        signingTokenHash: tokenHash,
        signingTokenExpiresAt: {
          $gt: new Date(),
        },
        signingTokenUsedAt: null,
        agreementStatus: "Sent",
      },
      {
        $set: {
          signingTokenUsedAt: new Date(),
          agreementStatus: "Signed",
          status: "Agreement Pending",
          "agreement.signedBy": String(signedBy).trim(),
          "agreement.signatureFont": signatureFont,
          "agreement.signedAt": new Date(),
        },
      },
      {
        runValidators: true,
      },
    );

    if (!application) {
      return res.status(410).json({
        success: false,
        message:
          "Agreement link expire ho gaya hai ya pehle hi use ho chuka hai.",
      });
    }

    return res.json({
      success: true,
      message: "Agreement successfully sign ho gaya.",
    });
  } catch (error) {
    console.error("Public agreement signing error:", error);

    return res.status(500).json({
      success: false,
      message: "Agreement sign nahi ho saka.",
    });
  }
});

/* =====================================================
   ADMIN
   GET SINGLE APPLICATION
===================================================== */

router.get("/:id", requireAdmin, async (req, res) => {
  try {
    const application = await Application.findById(req.params.id);

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application nahi mili.",
      });
    }

    return res.json({
      success: true,
      application,
    });
  } catch (error) {
    console.error("Get single application error:", error);

    return res.status(500).json({
      success: false,
      message: "Application load nahi ho saki.",
    });
  }
});

/* =====================================================
   ADMIN
   EDIT COMPLETE APPLICATION DETAILS
===================================================== */

router.patch(
  "/:id/edit",
  requireAdmin,
  upload.single("applicantPhoto"),
  async (req, res) => {
    let uploadedPhoto = null;
    let oldPhotoPublicId = "";

    try {
      const application = await Application.findById(req.params.id).select(
        "+aadhaarNumber",
      );

      if (!application) {
        return res.status(404).json({
          success: false,
          message: "Application nahi mili.",
        });
      }

      const body = req.body || {};

      /* =====================================
         PARSE ADDRESS
      ===================================== */

      let address = body.address;

      if (typeof address === "string") {
        try {
          address = JSON.parse(address);
        } catch {
          return res.status(400).json({
            success: false,
            message: "Address details invalid hain.",
          });
        }
      }

      /* =====================================
         PARSE PAYMENT
      ===================================== */

      let payment = body.payment;

      if (typeof payment === "string") {
        try {
          payment = JSON.parse(payment);
        } catch {
          return res.status(400).json({
            success: false,
            message: "Payment details invalid hain.",
          });
        }
      }

      /* =====================================
         STRING FIELDS
      ===================================== */

      const stringFields = [
        "applicantName",
        "fatherName",
        "dateOfBirth",
        "gender",
        "mobile",
        "email",
        "businessName",
        "vehicleNumber",
        "preferredLocation",
        "remarks",
      ];

      for (const field of stringFields) {
        if (body[field] !== undefined) {
          let value = String(body[field]).trim();

          if (field === "vehicleNumber") {
            value = value.toUpperCase();
          }

          if (field === "email") {
            value = value.toLowerCase();
          }

          application[field] = value;
        }
      }

      if (!application.applicantName || !application.mobile) {
        return res.status(400).json({
          success: false,
          message: "Applicant name aur mobile required hain.",
        });
      }

      /* =====================================
         AADHAAR VALIDATION
      ===================================== */

      if (body.aadhaarNumber !== undefined) {
        const aadhaar = String(body.aadhaarNumber).replace(/\D/g, "");

        if (aadhaar && !/^\d{12}$/.test(aadhaar)) {
          return res.status(400).json({
            success: false,
            message: "Aadhaar number exactly 12 digits ka hona chahiye.",
          });
        }

        application.aadhaarNumber = aadhaar;
      }

      /* =====================================
         BUSINESS MODEL
      ===================================== */

      if (body.businessModel !== undefined) {
        const allowedModels = ["FDP", "Mini Pump", "Bowser", ""];

        if (!allowedModels.includes(body.businessModel)) {
          return res.status(400).json({
            success: false,
            message: "Invalid business model.",
          });
        }

        application.businessModel = body.businessModel;
      }

      /* =====================================
         ADDRESS UPDATE
      ===================================== */

      if (address && typeof address === "object") {
        application.address = application.address || {};

        const addressFields = [
          "line",
          "villageTownCity",
          "district",
          "state",
          "pinCode",
        ];

        for (const field of addressFields) {
          if (address[field] !== undefined) {
            application.address[field] = String(address[field] || "").trim();
          }
        }
      }

      /* =====================================
         PAYMENT UPDATE
      ===================================== */

      if (payment && typeof payment === "object") {
        application.payment = application.payment || {};

        const paymentStringFields = [
          "transactionId",
          "paymentMethod",
          "screenshot",
          "rejectionReason",
        ];

        for (const field of paymentStringFields) {
          if (payment[field] !== undefined) {
            application.payment[field] = String(payment[field] || "").trim();
          }
        }

        if (payment.amount !== undefined) {
          const amount = Number(payment.amount);

          if (!Number.isFinite(amount) || amount < 0) {
            return res.status(400).json({
              success: false,
              message: "Valid payment amount enter karein.",
            });
          }

          application.payment.amount = amount;
        }

        if (payment.paymentDate !== undefined) {
          const date = payment.paymentDate
            ? new Date(payment.paymentDate)
            : null;

          if (date && Number.isNaN(date.getTime())) {
            return res.status(400).json({
              success: false,
              message: "Invalid payment date.",
            });
          }

          application.payment.paymentDate = date;
        }
      }

      /* =====================================
         STATUS UPDATE
      ===================================== */

      const statusFields = {
        status: APPLICATION_STATUSES,

        paymentStatus: ["Pending", "Submitted", "Verified", "Rejected"],

        documentStatus: [
          "Pending",
          "Under Verification",
          "Verified",
          "Rejected",
        ],

        fieldVerificationStatus: [
          "Pending",
          "Scheduled",
          "Completed",
          "Rejected",
        ],
      };

      for (const [field, allowedValues] of Object.entries(statusFields)) {
        if (body[field] !== undefined) {
          if (!allowedValues.includes(body[field])) {
            return res.status(400).json({
              success: false,
              message: `Invalid ${field}.`,
            });
          }

          application[field] = body[field];
        }
      }

      /* =====================================
         APPLICANT PHOTO UPDATE
      ===================================== */

      if (req.file) {
        // Purani photo ka ID pehle save karo
        oldPhotoPublicId = application.applicantPhoto?.publicId || "";

        // Nayi photo Cloudinary par upload karo
        uploadedPhoto = await uploadApplicantPhoto(req.file.buffer);

        if (
          !uploadedPhoto ||
          !uploadedPhoto.secure_url ||
          !uploadedPhoto.public_id
        ) {
          throw new Error("Applicant photo upload nahi ho saki.");
        }

        application.applicantPhoto = {
          url: uploadedPhoto.secure_url,
          publicId: uploadedPhoto.public_id,
        };
      }

      /* =====================================
         SAVE APPLICATION
      ===================================== */

      await application.save();

      // Database save successful hone ke baad
      // purani photo Cloudinary se delete karo.
      if (
        uploadedPhoto?.public_id &&
        oldPhotoPublicId &&
        oldPhotoPublicId !== uploadedPhoto.public_id
      ) {
        try {
          await cloudinary.uploader.destroy(oldPhotoPublicId);
        } catch (deleteError) {
          console.error("Old applicant photo delete error:", deleteError);
        }
      }

      /* =====================================
         RESPONSE
      ===================================== */

      const response = application.toObject();

      delete response.aadhaarNumber;

      return res.json({
        success: true,
        message: "Application details successfully update ho gayi hain.",
        application: response,
      });
    } catch (error) {
      console.error("Edit application error:", error);

      // Save fail hone par nayi uploaded photo cleanup karo
      if (uploadedPhoto?.public_id) {
        try {
          await cloudinary.uploader.destroy(uploadedPhoto.public_id);
        } catch (cleanupError) {
          console.error("New photo cleanup error:", cleanupError);
        }
      }

      return res.status(500).json({
        success: false,
        message: error.message || "Application details update nahi ho sakin.",
      });
    }
  },
);

/* =====================================================
   PUBLIC
   CERTIFICATE VERIFICATION
   QR CODE VERIFICATION
===================================================== */

router.get("/certificate/verify/:token", async (req, res) => {
  try {
    const application = await Application.findOne({
      certificateVerificationToken: req.params.token,
      certificateStatus: "Issued",
    }).select(
      "applicantName applicantPhoto vehicleNumber businessName businessModel preferredLocation address certificateNumber licenseNumber certificateDate certificateValidUpto certificateStatus applicationNumber",
    );

    if (!application) {
      return res.status(404).json({
        success: false,
        verified: false,
        message: "Certificate not found or verification failed.",
      });
    }

    return res.json({
      success: true,
      verified: true,

      certificate: {
        certificateNumber: application.certificateNumber,

        licenseNumber: application.licenseNumber,

        applicationNumber: application.applicationNumber,

        applicantName: application.applicantName,

        applicantPhoto: application.applicantPhoto?.url || "",

        vehicleNumber: application.vehicleNumber || "",

        businessName: application.businessName,

        businessModel: application.businessModel,

        preferredLocation: application.preferredLocation,

        address: application.address,

        certificateDate: application.certificateDate,

        certificateValidUpto: application.certificateValidUpto,

        status: application.certificateStatus,
      },
    });
  } catch (error) {
    console.error("Certificate verification error:", error);

    return res.status(500).json({
      success: false,
      verified: false,
      message: "Certificate verification failed.",
    });
  }
});

/* =====================================================
   CUSTOMER
   CERTIFICATE PDF
===================================================== */

router.get("/:id/certificate", requireCustomer, async (req, res) => {
  try {
    const application = await Application.findById(req.params.id);

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application nahi mili.",
      });
    }

    if (application.applicationNumber !== req.customer.applicationNumber) {
      return res.status(403).json({
        success: false,
        message: "Certificate access denied.",
      });
    }

    if (
      application.certificateStatus !== "Issued" ||
      !application.certificateNumber
    ) {
      return res.status(404).json({
        success: false,
        message: "Certificate abhi issue nahi hua hai.",
      });
    }

    const frontendUrl = (
      process.env.FRONTEND_URL || "http://localhost:5173"
    ).replace(/\/+$/, "");

    const pdf = await createCertificatePDF(application, frontendUrl);

    if (!pdf || !Buffer.isBuffer(pdf)) {
      throw new Error("Certificate PDF buffer generate nahi hua.");
    }

    const safeCertificateNumber = String(application.certificateNumber).replace(
      /[^a-zA-Z0-9-_]/g,
      "_",
    );

    res.setHeader("Content-Type", "application/pdf");

    res.setHeader(
      "Content-Disposition",
      `inline; filename="${safeCertificateNumber}.pdf"`,
    );

    res.setHeader("Content-Length", pdf.length);

    return res.send(pdf);
  } catch (error) {
    console.error("Certificate generation error:", error);

    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: error.message || "Certificate generate nahi ho saka.",
      });
    }

    return res.end();
  }
});

/* =====================================================
   MULTER ERROR HANDLER
===================================================== */

router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({
        success: false,
        message: "Photo ka size 5 MB se kam hona chahiye.",
      });
    }

    return res.status(400).json({
      success: false,
      message: error.message || "Photo upload mein problem hui.",
    });
  }

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.message || "Request process nahi ho saki.",
    });
  }

  next();
});

/* =====================================================
   EXPORT
===================================================== */

module.exports = router;
