---
title: Insights (Beta)
sidebar_label: Insights (Beta)
description: Experimental driving, charging, and parked-energy analytics in RivianMate.
---

# Insights (Beta)

Insights brings together driving, charging, and parked-energy information to
provide a higher-level view of vehicle usage.

<blockquote>
  **Beta feature:** Insights is experimental. Metrics, calculations, and
  presentation may change as telemetry coverage and results are evaluated.
  Do not treat experimental estimates as authoritative measurements.
</blockquote>

## What's included

### Driving insights

Driving insights summarize eligible completed drives:

- Average efficiency across eligible recorded drives.
- Number of drives included in the calculation.
- Combined distance and reported energy.
- Recorded elevation gained.
- Highest recorded drive speed.

A drive is eligible for the efficiency summary when it is completed, has at
least 1 km of recorded distance, and has a positive energy value.

Efficiency reuses RivianMate's existing drive-efficiency calculation and unit
preferences. Drive energy is derived from the vehicle's reported battery
state-of-charge change and reported battery capacity; it is not a direct
measurement from an independent energy meter.

All driving metrics use the eligible-drive subset described above. Individual
metrics use only records with the required field; for example, elevation
totals include only eligible drives with recorded elevation gain, and peak
speed includes only eligible drives with a recorded maximum speed.

Use **Show older drives** to load additional history. Driving metrics are
recalculated as older records are loaded. Until all available pages have been
loaded, the results represent only the currently loaded records, not lifetime
performance.

### Charging intelligence

Charging intelligence highlights the latest recorded charging session and
shows available session information:

- Reported energy, or estimated energy when reported energy is unavailable.
- Battery state-of-charge change.
- Average and peak charging power, when available.
- The charging power curve.

The charging curve may contain recorded readings as well as projected or
estimated values. These are distinguished in the chart.

Energy estimates are derived from battery state-of-charge and reported pack
capacity when session energy is unavailable. They should not be interpreted
as independently metered energy.

Use **Show older charging sessions** to load additional charging history.
This expands the loaded history but does not change the session featured in
the charging intelligence panel, which remains the latest session.

Charging records can originate from different supported telemetry sources.
Available fields and their precision can therefore vary by source.

### Parked energy

Parked-energy insights show available consumption windows, estimated range
impact, and source-provided usage categories.

Important considerations:

- Different windows can overlap. Do not add their energy values together.
- Usage categories depend on the telemetry source.
- A missing category or breakdown is unknown, not zero.
- Some sources provide total parked energy without a component breakdown.
- Parked-energy readings and estimated range impact are subject to telemetry
  availability and vehicle-reported values.

## Data sources and calculations

Insights reuses RivianMate's existing data collection, decoding, API, and
calculation paths rather than maintaining a separate telemetry pipeline.

| Area | Data used |
| --- | --- |
| Driving | Recorded drive distance, duration, energy, elevation, and speed |
| Drive efficiency | Existing drive-efficiency calculation using reported battery readings and capacity |
| Charging | Recorded charging sessions, state of charge, power, and charging-curve points |
| Estimated charging energy | State-of-charge change and reported pack capacity when reported session energy is unavailable |
| Parked energy | Vehicle telemetry and the existing parked-energy aggregation |

The availability and meaning of individual fields can vary with vehicle,
firmware, telemetry source, and observation period.

## Missing data and limitations

Insights does not assume that missing telemetry represents zero consumption
or zero activity.

A metric may be unavailable or may cover fewer records than another metric.
For example, some drives may have usable distance and energy but no elevation
reading. Charging sessions may have energy data but lack power readings or a
complete charging curve.

Other current limitations include:

- Results depend on the records collected and imported by RivianMate.
- Historical summaries cover only pages loaded in the current view.
- Different vehicles and telemetry sources may expose different fields.
- Weather and other contextual data may be unavailable for some drives.
- Estimated energy and range values are not independent meter readings.
- Charging-session breakdown fields may have source-specific meanings that
  require further validation.
- Parked-energy windows are not necessarily independent measurement periods.

## Beta validation

The Beta designation will remain until the feature has been evaluated against
a broader set of vehicles, telemetry sources, and longer observation periods.

Before removing the Beta designation, the project should establish:

1. Consistent behavior across supported vehicle models and telemetry sources.
2. Sufficient historical coverage to evaluate trends over time.
3. Validation of energy, efficiency, charging-curve, and parked-energy
   calculations against suitable reference data.
4. Appropriate handling of missing, estimated, and source-specific values.
5. Clear documentation of any remaining limitations.

Feedback and reproducible examples are useful during this validation period.
