const express = require("express");
const router = express.Router();

const fileUpload = require("express-fileupload");
const isAuthenticated = require("../middlewares/isAuthenticated");
const cloudinary = require("cloudinary").v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

const convertToBase64 = (file) => {
  //console.log(file);

  return `data:${file.mimetype};base64,${file.data.toString("base64")}`;
};

const Offer = require("../models/Offer");

router.post(
  "/offer/publish",
  isAuthenticated,
  fileUpload({ limits: { fileSize: 5 * 1024 * 1024 }, abortOnLimit: true }),
  async (req, res) => {
    try {
      if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
        return res.status(503).json({ message: "Service image indisponible." });
      }
      const uploadedPicture = req.files?.picture;
      if (!uploadedPicture || Array.isArray(uploadedPicture) || uploadedPicture.truncated ||
          uploadedPicture.size > 5 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(uploadedPicture.mimetype)) {
        return res.status(400).json({ message: "Image JPEG, PNG ou WebP requise (5 Mo maximum)." });
      }
      const rawPrice = req.body?.price;
      if (typeof rawPrice !== "string" && typeof rawPrice !== "number") {
        return res.status(400).json({ message: "Prix invalide." });
      }
      const numericPrice = Number(rawPrice);
      if (!Number.isFinite(numericPrice) || numericPrice <= 0 ||
          numericPrice > 999987.99 || Math.abs(numericPrice * 100 - Math.round(numericPrice * 100)) > 0.000001) {
        return res.status(400).json({ message: "Prix invalide." });
      }
      const pictureConverted = convertToBase64(uploadedPicture);

      const result = await cloudinary.uploader.upload(pictureConverted, {
        folder: "/vinted",
      });

      const {
        title,
        description,
        price,
        condition,
        city,
        brand,
        size,
        color,
        picture,
      } = req.body;
      //console.log(req.user);
      const newOffer = new Offer({
        product_name: title,
        product_description: description,
        product_price: numericPrice,
        product_details: [
          { MARQUE: brand },
          { TAILLE: size },
          { ETAT: condition },
          { COULEUR: color },
          { EMPLACEMENT: city },
        ],
        product_image: result,
        owner: req.user,
      });

      await newOffer.save();

      //console.log(newOffer);
      res.json(newOffer);
    } catch (error) {
      res.status(400).json({ message: "Requete annonce invalide." });
    }
  }
);

router.get("/offers", async (req, res) => {
  try {
    const { title, priceMin, priceMax, sort, page } = req.query;

    for (const value of [priceMin, priceMax]) {
      if (value !== undefined && (typeof value !== "string" || !value.trim() ||
          !Number.isFinite(Number(value)) || Number(value) < 0)) {
        return res.status(400).json({ message: "Filtre de prix invalide." });
      }
    }
    if (priceMin !== undefined && priceMax !== undefined && Number(priceMin) > Number(priceMax)) {
      return res.status(400).json({ message: "Filtre de prix invalide." });
    }
    const filters = {};
    if (title) {
      if (typeof title !== "string" || title.length > 100) {
        return res.status(400).json({ message: "Recherche invalide." });
      }
      filters.product_name = new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    }

    if (priceMin) {
      filters.product_price = { $gte: Number(priceMin) };
    }

    // console.log(filters);
    if (priceMax) {
      if (!filters.product_price) {
        filters.product_price = { $lte: Number(priceMax) };
      } else {
        filters.product_price.$lte = Number(priceMax);
      }
    }
    // console.log(filters);

    const sortFilter = {};
    if (sort === "price-desc") {
      sortFilter.product_price = "desc";
    } else if (sort === "price-asc") {
      sortFilter.product_price = "asc";
    }

    // 5 resultats par page : 1 skip 0, 2 skip 5, 3 skip 10, 4 skip 15
    // 3 resultats par page : 1 skip 0, 2 skip 3, 3 skip 6, 4 skip 9
    const limit = 20;
    let pageRequired = 1;
    if (page) {
      pageRequired = Number(page);
    }

    if (!Number.isSafeInteger(pageRequired) || pageRequired < 1 || pageRequired > 1000) {
      return res.status(400).json({ message: "Page invalide." });
    }
    const skip = (pageRequired - 1) * limit;

    const offers = await Offer.find(filters)
      .sort(sortFilter)
      .skip(skip)
      .limit(limit)
      // .select("product_name product_price owner")
      .populate("owner", "account _id");

    const offerCount = await Offer.countDocuments(filters);
    console.log(offerCount);

    res.json({ count: offerCount, offers: offers });
  } catch (error) {
    res.status(400).json({ message: "Requete annonce invalide." });
  }
});

router.get("/offer/:id", async (req, res) => {
  try {
    console.log(req.params);
    const offer = await Offer.findById(req.params.id).populate(
      "owner",
      "account _id"
    );
    res.json(offer);
  } catch (error) {
    res.status(400).json({ message: "Requete annonce invalide." });
  }
});

module.exports = router;
