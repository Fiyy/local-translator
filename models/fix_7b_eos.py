"""Tencent's Hy-MT2-7B GGUF names token 3 ("$") as end-of-text, so output stops at a dollar sign.
Copy the file and set the id to 127960 (<|eos|>), as in the original model's generation_config.json.
Usage: python fix_7b_eos.py SOURCE.gguf TARGET.gguf"""
import shutil, struct, sys

src, dst = sys.argv[1:]
KEY = b"tokenizer.ggml.eos_token_id" + struct.pack("<I", 4)  # 4 = uint32
with open(src, "rb") as f:
    head = f.read(64 * 1024 * 1024)
assert head[:4] == b"GGUF" and head.count(KEY) == 1
pos = head.index(KEY) + len(KEY)
assert struct.unpack_from("<I", head, pos)[0] == 3, "already fixed or a different file"
shutil.copyfile(src, dst)
with open(dst, "r+b") as f:
    f.seek(pos)
    f.write(struct.pack("<I", 127960))
print("fixed at byte", pos)
