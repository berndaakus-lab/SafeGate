-- Billing by school term.
--
-- Schools now pay for 1 term (4 months), 2 terms (8) or a full year (12), so
-- the payments table has to accept 4 and 8. The old 1, 3 and 6 month values
-- stay allowed: past and still-pending payments use them.
--
-- Run this BEFORE deploying the code that offers terms.

begin;

alter table public.payments drop constraint if exists payments_months_check;
alter table public.payments
  add constraint payments_months_check check (months in (1, 3, 4, 6, 8, 12));

commit;
