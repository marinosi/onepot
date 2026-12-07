# Athens asking-price model

The terminal scores the 6 December 2026 Athens Home Atlas listing snapshot. The target is the advertised ask in euros. The model has no matched closing-price labels. Recorded-transfer benchmarks in the listing brief describe separate cohorts.

## Reading a score

The asking gap is `100 × (advertised ask / estimated ask − 1)`. An ask 10% above the estimate can still be ordinary given observed model error. The terminal shows the gap alongside a range calibrated on listings excluded from fitting. Calibration uses separate absolute log-error quantiles for homes with known and missing ages. For calibration listings themselves, the range excludes residuals from their own likely-property group.

The training set covers apartments, studios, maisonettes and lofts of 15–400 m² with a positive ask and a named neighbourhood. Of 14,199 eligible observations, 14,135 have published estimates. We withheld loft scores after seeing 49.84% median error on just 13 test lofts. Evaluation below includes those lofts.

## Validation

The 15,215-row feed yielded 10,337 likely-property groups among eligible listings. Ads sharing source image IDs, long identical copy, certain address or pin signatures, or the same neighbourhood/type/rounded area/floor/bed count stay together. This deliberately groups some distinct homes too. Duplicate detection remains imperfect.

A seeded group hash reserved 2,145 listings for interval calibration and 2,112 for final evaluation. On the remainder we compared a structural CatBoost baseline, two enriched configurations and a fitted text correction on a separate validation split. The selected configuration uses depth 7 and 1,000 iterations. We refit on the 9,942 development rows for new-property inference. Listings in development receive five-fold out-of-group predictions. Calibration and test listings receive predictions from the development fit. Rankings exclude homes with withheld estimates.

| Evaluation | Median absolute percentage error | Within 20% of ask | 90th percentile error |
|---|---:|---:|---:|
| Held-out listings | 13.44% | 67.47% | 36.57% |
| Local median €/m² baseline, same listings | 21.33% | 47.96% | 54.77% |
| Separate geographic stress test, 1,070 listings | 18.60% | 53.83% | 42.68% |

The baseline uses training-only median €/m² by neighbourhood and type, falling back to type when a local cohort has fewer than five records. The geographic test holds out approximately kilometre-scale cells from development, also removing overlapping duplicate groups from training. It is a separate experiment. The held-out mean absolute error was €56,204. The 80% target interval covered 77.46% of the held-out asks. All evaluations are cross-sectional. They do not measure future pricing accuracy or closing-price accuracy.

## Features

CatBoost predicts log asking €/m² from area, type, floor, beds, baths, neighbourhood, reported coordinates and coordinate precision. Neighbourhood-estimated pins have missing coordinate inputs. Structured listing attributes supplement the model where available. Construction and renovation years can also come from explicit Greek or English phrases. Construction year was available for 7,041 eligible listings. Planned completion up to two years ahead is permitted. Invalid placeholder years are treated as missing.

The extractor identifies claims such as metro proximity, brightness, renovation, parking and lift access. Mentions are evidence from advertising copy. No independent transit-distance calculation is performed. A regularised TF-IDF text model corrects residual errors using words and word pairs. Numeric tokens, URLs and email addresses are stripped before vectorisation. Raw asking prices, listing IDs, agents, image IDs and transfer benchmarks are excluded as model inputs. Image IDs and addresses serve duplicate grouping only. Condition inferred from text can be wrong, and unmentioned amenities can still exist.

## Run locally

Install the pinned model packages in a Python 3.12 virtual environment using `pip install -r model/requirements.txt`. Run the commands below from the `spitogatos` directory. No database or server is needed for inference.

For an existing listing, supply its ID to retrieve its out-of-group estimate. Pass the current asking price to calculate the gap.

```sh
echo '{"id":"1121411260","price":475000}' | python model/predict.py
```

For a new home, supply its exact Atlas neighbourhood label, type and size. Add floor, beds, baths, coordinates and geocode precision when known. A property can include its description and whitelisted structured fields. The ask is optional. Changing the supplied ask changes only the comparison.

```json
{
  "kind": "Apartment",
  "location": "Kolonaki (Kolonaki - Lykavittos)",
  "area": 76,
  "floor": "1 st",
  "beds": 1,
  "baths": 1,
  "fields": {"year_of_construction": 1971},
  "description": "Bright apartment close to the metro."
}
```

Pass the JSON file to `python model/predict.py property.json`. The held-out accuracy figures describe the available snapshot feature mix. Predictions for manually entered homes with sparse details may be less reliable.

## Rebuild

Use the feature export from the same collection as the listing snapshot. The extractor reads existing source databases on bacon and emits a limited feature file. Keep source exports private.

```sh
ssh bacon 'python3 - /mnt/nvme/spitogatos/athens-center-sales' < model/extract.py > /private/tmp/athens-ask-inputs.jsonl
python model/train.py --feed web/listings.json --details /private/tmp/athens-ask-inputs.jsonl \
  --output backend/ask-model.json --weights model/ask-model.cbm
```

The terminal reads the snapshot timestamp before accepting scores. Training produces the static listing scores and audit in `backend/ask-model.json`, the CatBoost model, and the fitted text correction used by the command-line predictor. Regenerate them together when the collection changes.
