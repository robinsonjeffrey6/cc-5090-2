#!/usr/bin/env python3
"""船舱货载参照程序（仅依赖 Python 标准库）。

用途：
  1) 独立重算物理量，校验图形界面导出的 cargo_state_*.json；
  2) 直接对 scenarios/*.json 局面计算吃水姿态；
  3) 内置自测，核对“船尾等重对置→横倾抵消、纵倾保留”等关键结论。

公式与 src/physics.js 同源但独立实现，便于交叉验证。
运行：
  python3 -I reference/checker.py selfcheck
  python3 -I reference/checker.py scenario scenarios/stern_pair.json
  python3 -I reference/checker.py state cargo_state_four_point_cargo.json
"""
import json
import math
import sys

HULL_MASS = 80.0
HULL_CG = (3.0, 0.0)          # (x 船尾向, y 右舷向)
LCF = 1.5                     # 漂心纵向位置（纵倾转轴）
L, B, T0, GMT, GML = 20.0, 8.0, 3.0, 3.0, 28.0
HOLDS = {"P": (6.0, -3.0), "S": (6.0, 3.0)}
HATCH_HALF = 1.0
LASHING = {"P1": (4.0, -3.0), "P2": (8.0, -3.0),
           "S1": (4.0, 3.0),  "S2": (8.0, 3.0)}


def hold_of_y(y):
    return "P" if y < 0 else "S"


def box_center_y(box):
    t = box.get("transfer")
    if not t:
        return box["y"]
    return t["fromY"] + t["p"] * (t["toY"] - t["fromY"])


def switch_p(box):
    t = box["transfer"]
    if t["toY"] == t["fromY"]:
        return 0.5
    return max(0.0, min(1.0, -t["fromY"] / (t["toY"] - t["fromY"])))


def fragments(boxes, mode):
    """mode: 'progress' 连续分配；'instant' 过舱门中线整箱阶跃。"""
    out = []
    for b in boxes:
        t = b.get("transfer")
        if not t:
            out.append((b["id"], b["mass"], b["x"], b["y"], hold_of_y(b["y"])))
            continue
        p = max(0.0, min(1.0, t["p"]))
        src, dst = hold_of_y(t["fromY"]), hold_of_y(t["toY"])
        if mode == "instant":
            h = dst if p >= switch_p(b) else src
            out.append((b["id"], b["mass"], b["x"], HOLDS[h][1], h))
        else:
            out.append((b["id"], b["mass"] * (1 - p), b["x"], HOLDS[src][1], src))
            if p > 0:
                out.append((b["id"], b["mass"] * p, b["x"], HOLDS[dst][1], dst))
    return out


def moments(boxes, mode):
    mx = HULL_MASS * HULL_CG[0]
    my = HULL_MASS * HULL_CG[1]
    for _, mass, x, y, _ in fragments(boxes, mode):
        mx += mass * x
        my += mass * y
    return mx, my


def attitude(boxes, mode="progress"):
    mx, my = moments(boxes, mode)
    disp = HULL_MASS + sum(b["mass"] for b in boxes)
    trim_m = mx - disp * LCF          # 相对漂心的净纵向偏心矩
    heel = math.degrees(my / (disp * GMT))
    trim = math.degrees(trim_m / (disp * GML))
    return {"mode": mode, "Mx": round(mx, 3), "My": round(my, 3), "trimM": round(trim_m, 3),
            "heelDeg": round(heel, 3), "trimDeg": round(trim, 3),
            "displacement": disp}


def drafts(boxes, mode="progress"):
    a = attitude(boxes, mode)
    heel, trim = math.radians(a["heelDeg"]), math.radians(a["trimDeg"])
    hl, hb = L / 2, B / 2

    def d(sx, sy):
        return round(T0 + sx * trim + sy * heel, 3)

    return {"portBow": d(-hl, -hb), "stdBow": d(-hl, hb),
            "portStern": d(hl, -hb), "stdStern": d(hl, hb), "mean": T0}


def manifests(boxes):
    man = {"P": 0.0, "S": 0.0}
    for _, mass, _, _, h in fragments(boxes, "progress"):
        man[h] += mass
    man = {k: round(v, 3) for k, v in man.items()}
    man["grandTotal"] = round(HULL_MASS + man["P"] + man["S"], 3)
    return man


def check_state(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    boxes = data["boxes"]
    mode = data.get("mode", "progress")
    errors, notes = [], []

    calc_att = attitude(boxes, mode)
    calc_dr = drafts(boxes, mode)
    calc_man = manifests(boxes)

    if "attitude" in data:
        for k in ("heelDeg", "trimDeg", "Mx", "My"):
            if abs(calc_att[k] - data["attitude"][k]) > 0.02:
                errors.append("姿态字段 %s 不一致：参照=%s 界面=%s" % (k, calc_att[k], data["attitude"][k]))
    if "drafts" in data:
        for k in calc_dr:
            if abs(calc_dr[k] - data["drafts"][k]) > 0.02:
                errors.append("吃水字段 %s 不一致：参照=%s 界面=%s" % (k, calc_dr[k], data["drafts"][k]))
    if "manifests" in data:
        if abs(calc_man["grandTotal"] - data["manifests"]["grandTotal"]) > 0.02:
            errors.append("货单总重不一致")

    declared = sum(b["mass"] for b in boxes) + HULL_MASS
    if abs(declared - calc_man["grandTotal"]) > 1e-6:
        errors.append("质量守恒不成立：%s != %s" % (declared, calc_man["grandTotal"]))
    else:
        notes.append("质量守恒通过：全船总重 %.1f t" % declared)

    # 两种换舱约定对比
    ap, ai = attitude(boxes, "progress"), attitude(boxes, "instant")
    notes.append("进度法 heel=%s° trim=%s°；瞬时法 heel=%s° trim=%s°"
                 % (ap["heelDeg"], ap["trimDeg"], ai["heelDeg"], ai["trimDeg"]))

    print("== 校验文件：%s ==" % path)
    for n in notes:
        print("  [OK] " + n)
    for e in errors:
        print("  [FAIL] " + e)
    print("  参照姿态：", calc_att)
    print("  参照吃水：", calc_dr)
    print("  参照货单：", calc_man)
    return not errors


def check_scenario(path):
    with open(path, encoding="utf-8") as f:
        scn = json.load(f)
    print("== 局面：%s ==" % scn["name"])
    print("  说明：%s" % scn["description"])
    print("  进度分配姿态：", attitude(scn["boxes"], "progress"))
    print("  瞬时换舱姿态：", attitude(scn["boxes"], "instant"))
    print("  四角吃水：", drafts(scn["boxes"]))
    print("  两舱货单：", manifests(scn["boxes"]))
    return True


def selfcheck():
    ok = True

    def expect(name, cond, detail=""):
        nonlocal ok
        print(("  [PASS] " if cond else "  [FAIL] ") + name + (" — " + detail if detail else ""))
        ok = ok and cond

    print("== 内置自测 ==")
    # 1) 船尾等重对置：横倾抵消，纵倾保留
    stern = [
        {"id": "L1", "mass": 10, "x": 8, "y": -3, "attached": "P2"},
        {"id": "R1", "mass": 10, "x": 8, "y": 3, "attached": "S2"},
    ]
    a = attitude(stern)
    expect("等重对置横倾 My=0（抵消）", abs(a["My"] - (HULL_MASS * 0 + 10 * -3 + 10 * 3)) < 1e-9, "My=%s" % a["My"])
    expect("等重对置纵倾保留 Mx>0", a["Mx"] == HULL_MASS * 3 + 20 * 8, "Mx=%s" % a["Mx"])
    expect("横倾角为 0", abs(a["heelDeg"]) < 1e-9)
    expect("纵倾角非 0", abs(a["trimDeg"]) > 1e-6)

    # 2) 等质量不等距：手算符号
    arm = [
        {"id": "UL", "mass": 8, "x": 4, "y": -3},
        {"id": "UR", "mass": 8, "x": 4, "y": 1},
    ]
    my = moments(arm, "progress")[1]
    expect("不等距横向力矩为负（左舷倾）", abs(my - (8 * -3 + 8 * 1)) < 1e-9 and my < 0, "My=%s" % my)

    # 3) 跨舱箱：进度法连续、瞬时法阶跃，且两端一致、总重守恒
    box = {"id": "B", "mass": 10, "x": 4, "y": -3,
           "transfer": {"fromY": -3, "toY": 3, "p": 0.5}}
    mid_p = attitude([box], "progress")
    mid_i = attitude([box], "progress")  # 占位
    prog_my, inst_my = [], []
    for i in range(11):
        box["transfer"]["p"] = i / 10
        prog_my.append(moments([box], "progress")[1])
        inst_my.append(moments([box], "instant")[1])
    expect("进度法 My 单调上升且中途过零点",
           prog_my[0] < 0 and prog_my[-1] > 0 and any(abs(v) < 1e-9 for v in prog_my)
           and all(prog_my[i + 1] >= prog_my[i] for i in range(len(prog_my) - 1)),
           "首=%s 尾=%s" % (prog_my[0], prog_my[-1]))
    jump = [abs(inst_my[i + 1] - inst_my[i]) for i in range(9)]
    expect("瞬时法在中线附近存在阶跃", max(jump) > 20, "最大跳跃=%s" % round(max(jump), 2))
    expect("两种约定起点一致", abs(prog_my[0] - inst_my[0]) < 1e-9)
    expect("两种约定终点一致", abs(prog_my[-1] - inst_my[-1]) < 1e-9)
    box["transfer"]["p"] = 0.5
    expect("跨舱中总重守恒", manifests([box])["grandTotal"] == HULL_MASS + 10)

    # 4) 四点目标：全部固定且平浮时达成
    fixed = [
        {"id": "B1", "mass": 5, "x": 4, "y": -3, "attached": "P1"},
        {"id": "B2", "mass": 5, "x": 8, "y": -3, "attached": "P2"},
        {"id": "B3", "mass": 5, "x": 4, "y": 3, "attached": "S1"},
        {"id": "B4", "mass": 5, "x": 8, "y": 3, "attached": "S2"},
    ]
    af = attitude(fixed)
    expect("对称四点固定后横倾归零", abs(af["heelDeg"]) < 1e-9)
    expect("对称四点固定后纵倾在 5° 达标线内", abs(af["trimDeg"]) <= 5, "trim=%s" % af["trimDeg"])
    print("  对称布局姿态：", af, "吃水：", drafts(fixed))
    return ok


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    cmd, arg = argv[1], argv[2] if len(argv) > 2 else None
    if cmd == "selfcheck":
        return 0 if selfcheck() else 1
    if cmd == "scenario" and arg:
        return 0 if check_scenario(arg) else 1
    if cmd == "state" and arg:
        return 0 if check_state(arg) else 1
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
