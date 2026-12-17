-- Private by inheritance: no bucket, link, new read grant or RLS exception.
alter table public.trust_provider_profiles
  add column photo_jpeg text check (octet_length(photo_jpeg) between 4 and 196608);
grant insert(photo_jpeg), update(photo_jpeg) on public.trust_provider_profiles to authenticated;

-- Validate the envelope of re-encoded JPEGs, not the entropy-coded pixels.
-- Byte positions below are zero-based, matching pg_catalog.get_byte.
create function public.trust_provider_photo_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  img bytea;
  n integer;
  pos integer := 2;
  marker integer;
  size_ integer;
  components integer;
  quant boolean := false;
  huff boolean := false;
  scan boolean := false;
  data_seen boolean := false;
begin
  if new.photo_jpeg is null then return new; end if;
  if octet_length(new.photo_jpeg) between 4 and 196608 then
    begin
      img:=decode(new.photo_jpeg,'base64');
    exception when data_exception then
      raise exception 'invalid profile photo' using errcode='23514';
    end;
  end if;
  n:=octet_length(img);
  if img is null or n<64 or n>147456 or
     replace(encode(img,'base64'),E'\n','')<>new.photo_jpeg or
     substring(img from 1 for 2)<>decode('ffd8','hex') or
     substring(img from n-1 for 2)<>decode('ffd9','hex') then
    raise exception 'invalid profile photo' using errcode='23514';
  end if;
  while pos+1<n loop
    if get_byte(img,pos)<>255 then
      exit when not scan;
      data_seen:=true;
      pos:=pos+1;
      continue;
    end if;
    marker:=get_byte(img,pos+1);
    pos:=pos+2;
    if marker=255 then pos:=pos-1; continue; end if;
    if scan and (marker=0 or marker between 208 and 215) then
      if marker=0 then data_seen:=true; end if;
      continue;
    end if;
    exit when scan and not data_seen;
    if marker=217 and pos=n and scan and data_seen then return new; end if;
    scan:=false;
    exit when pos+1>=n;
    size_:=get_byte(img,pos)*256+get_byte(img,pos+1);
    exit when size_<2 or pos+size_>n-2;
    if marker in (192,193,194) then
      exit when components is not null or size_<11 or get_byte(img,pos+2)<>8;
      components:=get_byte(img,pos+7);
      exit when components not in (1,3) or size_<>8+3*components
         or (256*get_byte(img,pos+3)+get_byte(img,pos+4)) not between 1 and 512
         or (256*get_byte(img,pos+5)+get_byte(img,pos+6)) not between 1 and 512;
    elsif marker=219 and size_>=67 then quant:=true;
    elsif marker=196 and size_>=20 then huff:=true;
    elsif marker=218 then
      exit when components is null or not quant or not huff or size_<8
        or get_byte(img,pos+2) not between 1 and components or size_<>6+2*get_byte(img,pos+2);
      scan:=true;
      data_seen:=false;
    elsif marker=221 and size_=4 then null;
    elsif marker=224 and size_=16 and substring(img from pos+3 for 5)=decode('4a46494600','hex') then null;
    elsif marker=226 and size_>=16 and substring(img from pos+3 for 12)=decode('4943435f50524f46494c4500','hex') then null;
    elsif marker=238 and size_=14 and substring(img from pos+3 for 5)=decode('41646f6265','hex') then null;
    else
      -- Reject APP1 (EXIF/GPS and XMP), comments, other private metadata and invalid segments.
      exit;
    end if;
    pos:=pos+size_;
  end loop;
  raise exception 'invalid profile photo' using errcode='23514';
end $$;
revoke all on function public.trust_provider_photo_guard() from public,anon,authenticated;
create trigger trust_provider_photo_check before insert or update of photo_jpeg
 on public.trust_provider_profiles for each row execute function public.trust_provider_photo_guard();
