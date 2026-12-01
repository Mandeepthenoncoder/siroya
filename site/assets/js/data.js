/* Siroya site content: the fallback used when the live catalog (/api/catalog)
   cannot be reached, and the first paint of the header and footer.
   Collections and categories mirror the live site; products come only from
   the live catalog. Regenerate from /api/catalog when collections change. */

window.SIROYA = {
  "site": {
    "name": "Siroya Jewellers",
    "tagline": "Your Family Jewellers",
    "since": 1976,
    "whatsapp": "971565006398",
    "phone": "+971 4 225 4254",
    "email": "accounts@siroya.com",
    "socials": {
      "instagram": "",
      "facebook": "",
      "youtube": ""
    },
    "leadEndpoint": "/api/leads"
  },
  "categories": [
    {
      "slug": "necklaces",
      "name": "Necklaces",
      "img": "assets/img/categories/necklaces-2026.jpg",
      "description": "From temple haarams to diamond rivieres, necklaces for every celebration.",
      "featured": true,
      "sort": 0
    },
    {
      "slug": "bangles",
      "name": "Bangles",
      "img": "assets/img/categories/bangles-2026.jpg",
      "description": "Bangles, kadas and bracelets, from bridal sets to everyday gold.",
      "featured": true,
      "sort": 1
    },
    {
      "slug": "earrings",
      "name": "Earrings",
      "img": "assets/img/categories/earrings-2026.jpg",
      "description": "Jhumkas, studs and hoops, chosen to frame every face and every occasion.",
      "featured": true,
      "sort": 2
    },
    {
      "slug": "rings",
      "name": "Rings",
      "img": "assets/img/categories/rings-2026.jpg",
      "description": "Solitaires, bands and cocktail rings for the promises you keep.",
      "featured": true,
      "sort": 3
    },
    {
      "slug": "chains",
      "name": "Chains",
      "img": "assets/img/categories/chains-2026.jpg",
      "description": "Fine, rope and statement chains in gold, made to wear every day.",
      "featured": true,
      "sort": 4
    },
    {
      "slug": "pendants",
      "name": "Pendants",
      "img": "assets/img/categories/pendants-2026.jpg",
      "description": "Pendants of devotion and delight, from Lakshmi coins to diamond drops.",
      "featured": true,
      "sort": 5
    }
  ],
  "collections": [
    {
      "slug": "sanskriti",
      "name": "Sanskriti",
      "kind": "Temple Jewellery",
      "short": "Temple jewellery for weddings, festivals and family celebrations.",
      "intro": "Sanskriti carries the craft of South Indian temple jewellery forward. Deities, lotus motifs and gold worked by hand, made to be worn on the days your family will remember.",
      "hero": "assets/img/collections/sanskriti-hero-2026.jpg",
      "cover": "assets/img/collections/sanskriti-cover-2026.jpg",
      "chapters": [
        {
          "title": "Carved from devotion",
          "text": "Each motif traces back to temple architecture: the lotus, the peacock, the goddess Lakshmi. Our karigars keep these forms true to their origin.",
          "img": "assets/img/collections/sanskriti-story-2026.jpg"
        },
        {
          "title": "Made for the mandap",
          "text": "Long haarams, layered necklaces and kasu malai, chosen with care for the bride and for every woman of the family beside her.",
          "img": "assets/img/collections/sanskriti-detail-2026.jpg"
        }
      ],
      "quote": "Traditions carried forward, one generation to the next.",
      "sort": 0
    },
    {
      "slug": "sanskriti-featherlight",
      "name": "Sanskriti Featherlight",
      "kind": "Lightweight Temple Jewellery",
      "short": "Temple jewellery, made light enough for every day.",
      "intro": "Sanskriti Featherlight carries the temple motifs of Sanskriti into lighter pieces that are easy to wear from morning to evening. New designs are arriving in our stores; ask our team what is available today.",
      "hero": "assets/img/collections/sanskriti-featherlight-hero-2026.jpg",
      "cover": "assets/img/collections/sanskriti-featherlight-cover-2026.jpg",
      "chapters": [
        {
          "title": "Light to wear",
          "text": "The goddess, the peacock and the lotus, crafted lighter so they can be worn every day.",
          "img": "assets/img/collections/sanskriti-featherlight-story-2026.jpg"
        },
        {
          "title": "Made for every day",
          "text": "Studs, jhumkas and slim kadas that move easily from work to family celebrations.",
          "img": "assets/img/collections/sanskriti-featherlight-detail-2026.jpg"
        }
      ],
      "quote": "Tradition, made light.",
      "sort": 1
    },
    {
      "slug": "sanskriti-heritage",
      "name": "Sanskriti Heritage",
      "kind": "Heritage-Inspired Temple Jewellery",
      "short": "Traditions carried forward through generations.",
      "intro": "A collection inspired by the grandeur of Indian temple jewellery, celebrating traditions carried forward through generations.",
      "hero": "assets/img/collections/sanskriti-heritage-hero-2026.jpg",
      "cover": "assets/img/collections/sanskriti-heritage-cover-2026.jpg",
      "chapters": [
        {
          "title": "Inspired by the temple",
          "text": "Grand necklaces and statement pieces shaped by the temple jewellery of South India.",
          "img": "assets/img/collections/sanskriti-heritage-story-2026.jpg"
        },
        {
          "title": "Carried forward",
          "text": "Designs made to be passed down, for the weddings and festivals your family will remember.",
          "img": "assets/img/collections/sanskriti-heritage-detail-2026.jpg"
        }
      ],
      "quote": "Traditions carried forward.",
      "sort": 2
    },
    {
      "slug": "rangmahal",
      "name": "Rangmahal",
      "kind": "Precious Stone Jewellery",
      "short": "Rubies, emeralds and sapphires, set in gold.",
      "intro": "Rangmahal means palace of colour. Rubies, emeralds and sapphires, selected for depth of colour and set in gold with the confidence of decades of design expertise.",
      "hero": "assets/img/collections/rangmahal-hero-2026.jpg",
      "cover": "assets/img/collections/rangmahal-cover-2026.jpg",
      "chapters": [
        {
          "title": "Colour, chosen with care",
          "text": "Every stone is selected for its colour first. Deep pigeon-blood reds, forest emeralds, cornflower sapphires.",
          "img": "assets/img/collections/rangmahal-story-2026.jpg"
        },
        {
          "title": "From the royal courts",
          "text": "Polki-inspired settings and Mughal motifs, reworked for celebrations today.",
          "img": "assets/img/collections/rangmahal-detail-2026.jpg"
        }
      ],
      "quote": "Jewellery that connects generations.",
      "sort": 3
    },
    {
      "slug": "carnival",
      "name": "Carnival",
      "kind": "Colourstone Jewellery",
      "short": "Made for every shade of you.",
      "intro": "Carnival is coloured stone jewellery, a celebration in every colour. Emeralds, rubies and pearls set in gold, made to be worn and enjoyed.",
      "hero": "assets/img/collections/carnival-hero-2026.jpg",
      "cover": "assets/img/collections/carnival-cover-2026.jpg",
      "chapters": [
        {
          "title": "A celebration in every colour",
          "text": "Greens, reds and soft pinks come together in necklaces made for festive days.",
          "img": "assets/img/collections/carnival-story-2026.jpg"
        },
        {
          "title": "Made for every shade of you",
          "text": "From delicate pendants to full sets, there is a Carnival piece for every mood.",
          "img": "assets/img/collections/carnival-detail-2026.jpg"
        }
      ],
      "quote": "A celebration in every colour.",
      "sort": 4
    },
    {
      "slug": "sitara",
      "name": "Sitara",
      "kind": "Diamond Jewellery",
      "short": "The star of every celebration.",
      "intro": "Sitara is jewellery made with finest-grade diamonds, often paired with emeralds. Necklaces, earrings, bangles and rings for the celebrations you will remember.",
      "hero": "assets/img/collections/sitara-hero-2026.jpg",
      "cover": "assets/img/collections/sitara-cover-2026.jpg",
      "chapters": [
        {
          "title": "Finest-grade diamonds",
          "text": "Every Sitara piece is set with diamonds chosen for their sparkle, framed in gold.",
          "img": "assets/img/collections/sitara-story-2026.jpg"
        },
        {
          "title": "Emeralds in the light",
          "text": "Deep green stones bring colour to the brilliance, from studs and jhumkas to statement necklaces.",
          "img": "assets/img/collections/sitara-detail-2026.jpg"
        }
      ],
      "quote": "The star of every celebration.",
      "sort": 5
    },
    {
      "slug": "haveli",
      "name": "Haveli",
      "kind": "The Polki Collection",
      "short": "The polki of your dreams.",
      "intro": "Haveli brings polki into the light of old Rajasthani courtyards. Uncut diamonds with emeralds and rubies, set in gold for weddings and the celebrations around them.",
      "hero": "assets/img/collections/haveli-hero-2026.jpg",
      "cover": "assets/img/collections/haveli-cover-2026.jpg",
      "chapters": [
        {
          "title": "Uncut, and full of light",
          "text": "Polki keeps the diamond close to how it was found, so every piece catches soft light in its own way.",
          "img": "assets/img/collections/haveli-story-2026.jpg"
        },
        {
          "title": "Made for the wedding season",
          "text": "Chokers, long haars, chandbalis, kadas and rings, chosen to be worn together or on their own.",
          "img": "assets/img/collections/haveli-detail-2026.jpg"
        }
      ],
      "quote": "The polki of your dreams.",
      "sort": 6
    },
    {
      "slug": "mehfil",
      "name": "Mehfil",
      "kind": "Chakri Polki",
      "short": "Chakri polki, made for the spotlight.",
      "intro": "Mehfil is chakri polki made for evenings of music and family. Light necklaces that catch the candlelight, easy to wear from the sangeet to the reception.",
      "hero": "assets/img/collections/mehfil-hero-2026.jpg",
      "cover": "assets/img/collections/mehfil-cover-2026.jpg",
      "chapters": [
        {
          "title": "Made for the spotlight",
          "text": "Chakri polki necklaces that sit close and shine under every light of the evening.",
          "img": "assets/img/collections/mehfil-story-2026.jpg"
        },
        {
          "title": "Light to wear, all night",
          "text": "Fine settings keep each piece comfortable from the first song to the last.",
          "img": "assets/img/collections/mehfil-detail-2026.jpg"
        }
      ],
      "quote": "Made for the spotlight.",
      "sort": 7
    },
    {
      "slug": "evermore",
      "name": "Evermore",
      "kind": "Lab-Grown Diamond Jewellery",
      "short": "Lab grown diamonds, crafted for today.",
      "intro": "Evermore offers the brilliance of diamond with a modern choice. Lab grown diamonds in designs made for the way you dress every day.",
      "hero": "assets/img/collections/evermore-hero-2026.jpg",
      "cover": "assets/img/collections/evermore-cover-2026.jpg",
      "chapters": [
        {
          "title": "A modern choice",
          "text": "Physically and chemically diamond, grown with care and set in contemporary designs.",
          "img": "assets/img/collections/evermore-story-2026.jpg"
        },
        {
          "title": "Everyday brilliance",
          "text": "Rings, tennis bracelets and studs made to be worn often, not saved for once a year.",
          "img": "assets/img/collections/evermore-detail-2026.jpg"
        }
      ],
      "quote": "Rooted in heritage. Inspired by the future.",
      "sort": 8
    }
  ],
  "products": [],
  "stores": [
    {
      "slug": "deira",
      "name": "Deira Gold Souk",
      "address": "Shop 12, Building 6B, Hind Plaza, New Gold Souq Extension, Deira, Dubai",
      "hours": "",
      "phone": "+971 52 546 4326",
      "map": "https://g.co/kgs/RuXck2w",
      "img": "assets/img/stores/deira.jpg"
    },
    {
      "slug": "karama",
      "name": "Karama Centre",
      "address": "Shop 44-46, Karama Center, Al Karama, Dubai",
      "hours": "",
      "phone": "+971 50 816 6261",
      "map": "https://g.co/kgs/JdPmHgx",
      "img": "assets/img/stores/karama.jpg"
    },
    {
      "slug": "qusais",
      "name": "Al Qusais",
      "address": "Sheikh Colony, Al Qusais 1, Dubai",
      "hours": "",
      "phone": "+971 50 185 3668",
      "map": "https://g.co/kgs/5NuUgSj",
      "img": "assets/img/stores/qusais.jpg"
    },
    {
      "slug": "meena-bazaar",
      "name": "Meena Bazaar",
      "address": "Cosmo Lane, Meena Bazaar, Al Fahidi, Bur Dubai",
      "hours": "",
      "phone": "",
      "map": "https://g.co/kgs/wdcrg2y",
      "img": "assets/img/stores/meena-bazaar.jpg"
    }
  ]
};
