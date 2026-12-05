-- Offline Checkout Lab schema. All data is synthetic.

create table tills (
  till_id text primary key
);

create table products (
  product_id  text primary key,
  name        text not null,
  price_cents int  not null check (price_cents > 0),
  on_hand     int  not null check (on_hand >= 0)
);

-- Stock set aside for one till. reserved = units_allocated - units_consumed.
create table till_allocations (
  allocation_id   uuid primary key,
  till_id         text not null references tills,
  product_id      text not null references products,
  units_allocated int  not null check (units_allocated > 0),
  units_consumed  int  not null default 0,
  created_at      timestamptz not null default now(),
  check (units_consumed between 0 and units_allocated)
);

create table sales (
  sale_id       uuid primary key,
  till_id       text not null references tills,
  allocation_id uuid not null references till_allocations,
  receipt_no    text not null,
  payload_hash  text not null,
  payload       jsonb not null,
  receipt       jsonb not null,
  recorded_at   timestamptz not null,
  unique (till_id, receipt_no)
);

create table inventory_movements (
  movement_id bigserial primary key,
  product_id  text not null references products,
  delta       int  not null,
  reason      text not null check (reason in ('sale', 'stock_received')),
  sale_id     uuid unique references sales,
  created_at  timestamptz not null default now()
);

insert into tills (till_id) values ('TILL-01'), ('TILL-02');
insert into products (product_id, name, price_cents, on_hand) values ('LAB-MUG', 'Lab Mug', 1200, 1);
