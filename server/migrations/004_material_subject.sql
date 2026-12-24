alter table materials add column subject text not null default '';
-- Existing materials take the subject of the first class they were shared with.
update materials m set subject = coalesce((
  select c.subject from material_classes mc join classes c on c.id = mc.class_id where mc.material_id = m.id order by c.created_at limit 1
), '');
