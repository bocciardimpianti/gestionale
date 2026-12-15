-- Spese aziendali: data di pagamento (quando è stata pagata o quando va pagata). Si può eseguire anche più volte.
alter table public.spese_aziendali add column if not exists data_pagamento date;
create index if not exists spese_aziendali_data_pagamento on public.spese_aziendali (data_pagamento);
notify pgrst, 'reload schema';
