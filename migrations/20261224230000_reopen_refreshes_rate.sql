-- Al reabrir un pago se busca otra vez la tasa de su fecha. Antes conservaba la
-- que tenía al revisarlo, aunque se hubiera corregido o borrado mientras tanto.
create or replace function apply_exchange_rate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare found_rate public.exchange_rates;
begin
  if new.paid_currency = new.currency then
    new.exchange_rate := null;
    new.rate_day := null;
    new.credited_amount := new.paid_amount;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.status = 'pending' and old.status <> 'pending' then
    new.exchange_rate := null;
  end if;
  if new.exchange_rate is null then
    found_rate := public.rate_on(new.paid_on);
    new.exchange_rate := found_rate.rate;
    new.rate_day := found_rate.day;
  end if;
  new.credited_amount := case
    when new.currency = 'USD' and new.paid_currency = 'VES' then round(new.paid_amount / new.exchange_rate, 2)
    when new.currency = 'VES' and new.paid_currency = 'USD' then round(new.paid_amount * new.exchange_rate, 2)
  end;

  if tg_op = 'UPDATE' and new.status = 'approved' and old.status <> 'approved' and new.credited_amount is null then
    raise exception 'Falta la tasa del %. Cárgala en Ajustes y vuelve a aprobar', to_char(new.paid_on, 'DD/MM/YYYY');
  end if;
  return new;
end $$;
