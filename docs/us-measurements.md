# U.S. nutrition measurements

The input/display helper follows the user-provided [U.S. Standard Measurements Cheat Sheet](https://docs.google.com/document/d/1qlf5r6iqjREU-D4Jxwpnx8RlysMzBTAGUq-hyEEtzs8/edit).

## Nutrition storage

U.S. amounts are presentation units. Nutrition actions normalize mass to grams and volume to milliliters; serving counts remain servings. Saved recipe ingredients, journal quantities, plan snapshots, nutrient facts, and USDA gram portions keep their existing canonical values and schemas. Changing how a value is displayed does not update its stored amount. When a person types a changed amount, the entered unit is converted to its same-dimension canonical unit.

Mass ounces (`oz`) and fluid ounces (`fl oz`) are separate. Household volumes convert only to milliliters. A volume amount is not converted to food weight unless that food has an explicit measured mass/volume relationship. The catalog browser continues to show USDA portions with their source-provided gram weights; the input adapter does not infer a cup-to-gram mapping from those labels. An unavailable conversion stays unknown and is explained; it is never replaced by zero or an assumed density.

## U.S. household volume

The helper uses customary relationships internally and rounds metric labels for display:

- 3 tsp = 1 tbsp; 2 tbsp = 1 fl oz; 8 fl oz = 1 U.S. cup.
- 2 U.S. cups = 1 pint; 2 pints = 1 quart; 4 quarts = 1 gallon.
- Metric equivalents are shown approximately as 5 mL, 15 mL, 30 mL, 237 mL, 473 mL, 946 mL, and 3.79 L.
- A nutrition-label cup of 240 mL is a separate input choice from the customary U.S. cup of about 237 mL.

## U.S. mass

The helper uses precise avoirdupois factors for calculations and guide-rounded values for display: 1 oz = 28.349523125 g (shown as 28.35 g), and 1 lb = 16 oz = 453.59237 g (shown as 453.6 g).

The existing body-tracking measurements in pounds and inches remain unchanged. No cooking/baking conversions, universal density rules, or new stored measurement preferences are introduced by this guide.
