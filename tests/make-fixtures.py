# 테스트용 가상 파일 만들기: python3 tests/make-fixtures.py  (Pillow 필요). 글자 PDF는 e2e.mjs가 브라우저로 만든다.
from PIL import Image, ImageDraw
import os
d = os.path.join(os.path.dirname(__file__), "fixtures"); os.makedirs(d, exist_ok=True)
pages = []
for i in range(3):
    im = Image.new("RGB", (1240, 1754), "white"); dr = ImageDraw.Draw(im)
    for y in range(150, 1500, 90): dr.rectangle([120, y, 1120, y + 30], fill=(40, 40, 40))
    dr.text((120, 80), f"SCAN PAGE {i+1}", fill="black"); pages.append(im)
pages[0].save(f"{d}/scan.pdf", save_all=True, append_images=pages[1:], resolution=150)
Image.frombytes("RGB", (2600, 2600), os.urandom(2600 * 2600 * 3)).save(f"{d}/big.png", compress_level=1)
open(f"{d}/long.txt", "w").write("\n\n".join(f"{i}번째 문단. 이 강의는 데이터 구조의 기본 개념을 설명한다. 배열, 연결 리스트, 스택, 큐의 차이를 예시와 함께 다룬다." * 4 for i in range(330)))
im = Image.new("RGB", (800, 600), (250, 250, 245)); ImageDraw.Draw(im).rectangle([80, 80, 720, 200], fill=(30, 60, 160)); im.save(f"{d}/board.jpg", quality=85)
print("ok")
