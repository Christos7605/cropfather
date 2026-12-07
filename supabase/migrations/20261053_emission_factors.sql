-- 20261053_emission_factors.sql
-- Published factors for the crops and inputs Cropfather already stores.
-- The field page multiplies these only by figures the farmer recorded on a season.
-- Missing inputs stay missing. Nothing here is a typical fertiliser rate or a typical yield.
--
-- Idempotent. Safe to run more than once. Does not touch farmer rows.

begin;

create table if not exists public.emission_factors (
  id      text primary key,
  crop_id text references public.crops (id) on delete cascade,
  value   numeric not null,
  unit    text not null,
  source  text not null
);

-- Electricity. DAPEEP residual mix 2024, direct CO2, published June 2025.
-- This is the mix for electricity that was not covered by guarantees of origin.
-- It is not a full lifecycle figure.
insert into public.emission_factors (id, crop_id, value, unit, source) values
  ('electricity_co2_kg_per_kwh', null, 0.36751, 'kg_co2_per_kwh',
   'ΔΑΠΕΕΠ, Ενεργειακό Μείγμα 2024, residual mix, direct CO2 367.51 g/kWh. https://www.dapeep.gr/wp-content/uploads/2025/06/ΕΝΕΡΓΕΙΑΚΟ-ΜΕΙΓΜΑ-2024-2.pdf')
on conflict (id) do update set value = excluded.value, unit = excluded.unit, source = excluded.source, crop_id = excluded.crop_id;

-- Diesel for an irrigation pump. The inventory gives the factor per tonne of fuel.
-- The pump is stationary, so the stationary methane and nitrous oxide factors are used,
-- not the off-road machinery factors. Density is the midpoint of the EN 590 range,
-- because the season stores litres and the inventory factor is per tonne.
insert into public.emission_factors (id, crop_id, value, unit, source) values
  ('diesel_co2_t_per_tj', null, 73.78, 't_co2_per_tj',
   'Greece NIR April 2025, Table 3.13, diesel oil (thermal) fossil, oxidation 100%'),
  ('diesel_ncv_tj_per_t', null, 0.04280, 'tj_per_t',
   'Same table, 42.80 TJ/kt, which is 0.04280 TJ per tonne. The YPEN 2022 coefficient sheet prints the same 0.04280 TJ/tn.'),
  ('diesel_ch4_kg_per_tj', null, 3.00, 'kg_per_tj',
   'YPEN 2022 stationary diesel, CH4 3.00 kg/TJ. An irrigation pump is stationary, so the off-road factor is not used.'),
  ('diesel_n2o_kg_per_tj', null, 0.60, 'kg_per_tj',
   'YPEN 2022 stationary diesel, N2O 0.60 kg/TJ. The off-road figure of 28.60 kg/TJ is not used.'),
  ('diesel_density_kg_per_l', null, 0.8325, 'kg_per_l',
   'Midpoint of the EN 590 density range at 15 °C, 0.820–0.845 kg/L. Conversion only.')
on conflict (id) do update set value = excluded.value, unit = excluded.unit, source = excluded.source, crop_id = excluded.crop_id;

-- Warming potentials used by the Greek inventory (AR5, 100-year).
insert into public.emission_factors (id, crop_id, value, unit, source) values
  ('ch4_gwp', null, 28, 'gwp_100', 'Greece NIR 2025, Table 1.3, methane'),
  ('n2o_gwp', null, 265, 'gwp_100', 'Greece NIR 2025, Table 1.3, nitrous oxide')
on conflict (id) do update set value = excluded.value, unit = excluded.unit, source = excluded.source, crop_id = excluded.crop_id;

-- Field nitrous oxide. Dry climate, because the coastal and Mediterranean fields of Greece
-- fall in the IPCC dry class. Wet synthetic fertiliser (0.016) is not used as the default.
insert into public.emission_factors (id, crop_id, value, unit, source) values
  ('n2o_ef1_dry', null, 0.005, 'kg_n2o_n_per_kg_n',
   'IPCC 2019 Refinement, Volume 4, Chapter 11, Table 11.1, EF1 dry climate, all nitrogen inputs')
on conflict (id) do update set value = excluded.value, unit = excluded.unit, source = excluded.source, crop_id = excluded.crop_id;

-- Fertiliser manufacture. EU plant-gate averages, not Greek factory data.
-- The season stores a nutrient percent, not whether the nitrogen was urea or ammonium nitrate,
-- so the ammonium nitrate, TSP and muriate of potash figures are the ones applied.
insert into public.emission_factors (id, crop_id, value, unit, source) values
  ('fertiliser_n_co2e_kg_per_kg', null, 3.319, 'kg_co2e_per_kg_n',
   'Fertilizers Europe / IFS Prague 2018, EU average ammonium nitrate, reference year 2011, plant gate, excluding CO2 captured in the product'),
  ('fertiliser_p2o5_co2e_kg_per_kg', null, 0.375, 'kg_co2e_per_kg_p2o5',
   'Brentrup et al., TSP 48% P2O5 at 0.18 kg CO2e per kg product, which is 0.375 per kg P2O5'),
  ('fertiliser_k2o_co2e_kg_per_kg', null, 0.383, 'kg_co2e_per_kg_k2o',
   'Brentrup et al., MOP 60% K2O at 0.23 kg CO2e per kg product, which is 0.383 per kg K2O')
on conflict (id) do update set value = excluded.value, unit = excluded.unit, source = excluded.source, crop_id = excluded.crop_id;

-- Gross energy of the harvested product, as fed, MJ per kg.
-- Only crops whose catalogue yield is the same product as the feed table row.
-- Cotton is seed cotton, not cottonseed. Peanut has only meal rows. Vetch has no row.
-- Sugar beet is not fodder beet. Fallow and other have no product.
insert into public.emission_factors (id, crop_id, value, unit, source)
select v.id, v.crop_id, v.value, 'mj_per_kg', v.source
from (values
  ('energy_mj_per_kg:wheat_durum', 'wheat_durum', 16.2, 'INRA-CIRAD-AFZ feed tables, Wheat durum, gross energy as fed'),
  ('energy_mj_per_kg:wheat_soft',  'wheat_soft',  15.8, 'INRA-CIRAD-AFZ feed tables, Wheat soft, gross energy as fed'),
  ('energy_mj_per_kg:barley',      'barley',      16.0, 'INRA-CIRAD-AFZ feed tables, Barley, gross energy as fed'),
  ('energy_mj_per_kg:maize',       'maize',       16.1, 'INRA-CIRAD-AFZ feed tables, Maize, gross energy as fed'),
  ('energy_mj_per_kg:rice',        'rice',        15.6, 'INRA-CIRAD-AFZ feed tables, Rice paddy, gross energy as fed'),
  ('energy_mj_per_kg:sorghum',     'sorghum',     16.5, 'INRA-CIRAD-AFZ feed tables, Sorghum, gross energy as fed'),
  ('energy_mj_per_kg:field_pea',   'field_pea',   16.0, 'INRA-CIRAD-AFZ feed tables, Pea, gross energy as fed'),
  ('energy_mj_per_kg:soybean',     'soybean',     21.0, 'INRA-CIRAD-AFZ feed tables, Soybean whole toasted, gross energy as fed'),
  ('energy_mj_per_kg:sunflower',   'sunflower',   26.6, 'INRA-CIRAD-AFZ feed tables, Sunflower seed whole, gross energy as fed'),
  ('energy_mj_per_kg:rapeseed',    'rapeseed',    26.9, 'INRA-CIRAD-AFZ feed tables, Rapeseed whole, gross energy as fed'),
  ('energy_mj_per_kg:alfalfa',     'alfalfa',     16.8, 'INRA-CIRAD-AFZ feed tables, Alfalfa dehydrated, gross energy as fed. This is dry hay.')
) as v(id, crop_id, value, source)
where exists (select 1 from public.crops c where c.id = v.crop_id)
on conflict (id) do update set value = excluded.value, unit = excluded.unit, source = excluded.source, crop_id = excluded.crop_id;

alter table public.emission_factors enable row level security;
drop policy if exists "emission_factors_read" on public.emission_factors;
create policy "emission_factors_read" on public.emission_factors for select using (true);

revoke all on public.emission_factors from anon, authenticated;
grant select on public.emission_factors to authenticated;

commit;
