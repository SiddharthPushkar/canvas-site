// Fonts that are loaded from Google Fonts. The Figma import (figma/convert.mjs) uses this list too.
export const GOOGLE_FONTS = ['DM Sans', 'Fraunces', 'Inter', 'JetBrains Mono', 'League Spartan', 'Lora', 'Manrope', 'Montserrat', 'Open Sans', 'Outfit', 'Parkinsans', 'Playfair Display', 'Plus Jakarta Sans', 'Poppins', 'Roboto', 'Source Serif 4', 'Space Grotesk', 'Work Sans'];
export const fontLink = (family) => `https://fonts.googleapis.com/css2?family=${family.replaceAll(' ', '+')}:wght@400;500;600;700&display=swap`;
