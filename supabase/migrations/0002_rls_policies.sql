-- Migration 0002: Row Level Security (RLS) policies per role on every table.
-- Roles: student, kitchen_owner, delivery_staff, super_admin.

create or replace function current_user_role()
returns user_role language sql stable security definer as $$
  select role from public.users where id = auth.uid();
$$;

create or replace function is_super_admin()
returns boolean language sql stable security definer as $$
  select coalesce(current_user_role() = 'super_admin', false);
$$;

create or replace function owns_kitchen(k_id uuid)
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.kitchens where id = k_id and owner_id = auth.uid()
  );
$$;

create or replace function staffs_kitchen(k_id uuid)
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.kitchen_staff where kitchen_id = k_id and user_id = auth.uid()
  );
$$;

-- Enable RLS on every table
alter table users enable row level security;
alter table kitchens enable row level security;
alter table kitchen_staff enable row level security;
alter table plans enable row level security;
alter table subscriptions enable row level security;
alter table subscription_days enable row level security;
alter table menus enable row level security;
alter table menu_items enable row level security;
alter table deliveries enable row level security;
alter table skips enable row level security;
alter table payments enable row level security;
alter table credits enable row level security;
alter table notifications enable row level security;
alter table audit_log enable row level security;

-- users
create policy users_select on users for select using (
  id = auth.uid() or is_super_admin()
);
create policy users_update_self on users for update using (
  id = auth.uid() or is_super_admin()
) with check (
  is_super_admin() or (id = auth.uid() and role = (select role from users where id = auth.uid()))
);

-- kitchens
create policy kitchens_select on kitchens for select using (
  status = 'approved' or owner_id = auth.uid() or staffs_kitchen(id) or is_super_admin()
);
create policy kitchens_insert_owner on kitchens for insert with check (
  owner_id = auth.uid() and current_user_role() in ('kitchen_owner', 'super_admin')
);
create policy kitchens_update_owner_or_admin on kitchens for update using (
  owner_id = auth.uid() or is_super_admin()
);

-- kitchen_staff
create policy kitchen_staff_select on kitchen_staff for select using (
  user_id = auth.uid() or owns_kitchen(kitchen_id) or is_super_admin()
);
create policy kitchen_staff_manage on kitchen_staff for all using (
  owns_kitchen(kitchen_id) or is_super_admin()
);

-- plans
create policy plans_select on plans for select using (
  active = true or owns_kitchen(kitchen_id) or is_super_admin()
);
create policy plans_manage on plans for all using (
  owns_kitchen(kitchen_id) or is_super_admin()
);

-- subscriptions (students can ONLY see their own!)
create policy subscriptions_select on subscriptions for select using (
  student_id = auth.uid() or owns_kitchen(kitchen_id) or staffs_kitchen(kitchen_id) or is_super_admin()
);
create policy subscriptions_insert_student on subscriptions for insert with check (
  student_id = auth.uid()
);
create policy subscriptions_update on subscriptions for update using (
  owns_kitchen(kitchen_id) or is_super_admin()
);

-- subscription_days
create policy sub_days_select on subscription_days for select using (
  exists (
    select 1 from subscriptions s
    where s.id = subscription_days.subscription_id
      and (s.student_id = auth.uid() or owns_kitchen(s.kitchen_id) or staffs_kitchen(s.kitchen_id) or is_super_admin())
  )
);
create policy sub_days_manage on subscription_days for update using (
  exists (
    select 1 from subscriptions s
    where s.id = subscription_days.subscription_id
      and (s.student_id = auth.uid() or owns_kitchen(s.kitchen_id) or staffs_kitchen(s.kitchen_id) or is_super_admin())
  )
);

-- menus
create policy menus_select on menus for select using (
  published = true or owns_kitchen(kitchen_id) or staffs_kitchen(kitchen_id) or is_super_admin()
);
create policy menus_manage on menus for all using (
  owns_kitchen(kitchen_id) or is_super_admin()
);

-- menu_items
create policy menu_items_select on menu_items for select using (
  exists (
    select 1 from menus m
    where m.id = menu_items.menu_id
      and (m.published = true or owns_kitchen(m.kitchen_id) or staffs_kitchen(m.kitchen_id) or is_super_admin())
  )
);
create policy menu_items_manage on menu_items for all using (
  exists (
    select 1 from menus m
    where m.id = menu_items.menu_id and (owns_kitchen(m.kitchen_id) or is_super_admin())
  )
);

-- deliveries
create policy deliveries_select on deliveries for select using (
  student_id = auth.uid() or owns_kitchen(kitchen_id) or staffs_kitchen(kitchen_id) or is_super_admin()
);
create policy deliveries_write_staff on deliveries for insert with check (
  owns_kitchen(kitchen_id) or staffs_kitchen(kitchen_id) or is_super_admin()
);
create policy deliveries_update_staff on deliveries for update using (
  owns_kitchen(kitchen_id) or staffs_kitchen(kitchen_id) or is_super_admin()
);

-- skips
create policy skips_select on skips for select using (
  student_id = auth.uid()
  or exists (
    select 1 from subscriptions s where s.id = skips.subscription_id
      and (owns_kitchen(s.kitchen_id) or is_super_admin())
  )
);
create policy skips_insert_student on skips for insert with check (
  student_id = auth.uid()
);

-- payments
create policy payments_select on payments for select using (
  student_id = auth.uid()
  or exists (
    select 1 from subscriptions s where s.id = payments.subscription_id
      and (owns_kitchen(s.kitchen_id) or is_super_admin())
  )
);

-- credits
create policy credits_select on credits for select using (
  student_id = auth.uid() or is_super_admin()
);

-- notifications
create policy notifications_select on notifications for select using (
  user_id = auth.uid() or is_super_admin()
);
create policy notifications_update_self on notifications for update using (
  user_id = auth.uid() or is_super_admin()
);

-- audit_log (super_admin read-only; writes happen via service role)
create policy audit_log_select_admin on audit_log for select using (
  is_super_admin()
);
