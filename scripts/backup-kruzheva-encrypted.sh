#!/usr/bin/env bash
# Create one encrypted snapshot. No upload, rotation or deletions of prior copies.
set -Eeuo pipefail
umask 077

die() { printf '%s\n' "$*" >&2; exit 1; }
if (( $# < 3 || $# > 4 )); then
  die 'Использование: backup-kruzheva-encrypted.sh БАЗА ОТКРЫТЫЙ_КЛЮЧ КАТАЛОГ [ИМЯ.sqlite.age]'
fi
source_db=$1
recipient_file=$2
destination_dir=$3
name=${4-}
script_dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
command -v age >/dev/null || die 'Не установлен age.'
[[ -f "$recipient_file" && ! -L "$recipient_file" ]] || die 'Ожидается файл с открытым ключом age.'
[[ $(stat -c '%s' -- "$recipient_file") -le 256 ]] || die 'Ожидается один открытый ключ age.'
recipient=$(tr -d '\r' < "$recipient_file")
[[ "$recipient" =~ ^age1[0-9a-z]{58}$ ]] || die 'Ожидается один открытый ключ age X25519.'
[[ -d "$destination_dir" && ! -L "$destination_dir" ]] || die 'Нужен существующий закрытый каталог для копий.'
parent=$(realpath -e -- "$destination_dir")
[[ $(stat -c '%u' -- "$parent") = "$(id -u)" && $(stat -c '%a' -- "$parent") = 700 ]] ||
  die 'Каталог копий должен принадлежать текущему пользователю и иметь права 700.'

# Do not leave an unencrypted snapshot on disk, even if the process is killed.
[[ $(stat -fc '%T' /dev/shm) = tmpfs ]] || die 'Для временной незашифрованной копии нужен tmpfs в /dev/shm.'
plain_dir=
cipher_dir=
cleanup() {
  [[ -z "$plain_dir" ]] || rm -rf -- "$plain_dir"
  [[ -z "$cipher_dir" ]] || rm -rf -- "$cipher_dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
plain_dir=$(mktemp -d -- /dev/shm/kruzheva-encrypt.XXXXXXXX)
cipher_dir=$(mktemp -d -- "$parent/.kruzheva-encrypt.XXXXXXXX")
if [[ -z "$name" ]]; then
  token=$(basename -- "$cipher_dir" | cut -d. -f3)
  name="kruzheva-$(date -u +%Y%m%d-%H%M%SZ)-$token.sqlite.age"
fi
[[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*\.sqlite\.age$ && $(printf '%s' "$name" | wc -c) -le 160 ]] ||
  die 'Имя копии должно оканчиваться на .sqlite.age и не содержать путь.'
final="$parent/$name"
[[ ! -e "$final" && ! -L "$final" ]] || die 'Копия с этим именем уже существует.'
plain="$plain_dir/snapshot.sqlite"
cipher="$cipher_dir/encrypted"
python3 "$script_dir/backup-kruzheva-db.py" "$source_db" "$plain"
age --encrypt --recipient "$recipient" --output "$cipher" "$plain"
test -s "$cipher"
chmod 600 -- "$cipher"
sync -f -- "$cipher"
# Link without replacement, including if another run published that name meanwhile.
ln -T -- "$cipher" "$final" || die 'Не удалось опубликовать копию без перезаписи.'
sync -f -- "$parent"
printf 'Зашифрованная копия сохранена: %s\n' "$final"
