// 由 scenarios/*.json 生成，勿手改：node tools/build_scenarios.js
window.SCENARIOS = [
  {
    "id": "four_point_cargo",
    "name": "四点固定小货舱·配平到港",
    "description": "四只货箱堆在左舷舱门附近，全部连接点空闲。把它们拖到四个绑扎点固定，并把横倾压到 2° 以内、纵倾压到 5° 以内。",
    "objective": {
      "id": "trim_to_port",
      "name": "稳性配平到港",
      "heelLimitDeg": 2,
      "trimLimitDeg": 5
    },
    "boxes": [
      {
        "id": "B1",
        "label": "货箱B1 12t",
        "mass": 12,
        "x": 3,
        "y": -1.2,
        "attached": null
      },
      {
        "id": "B2",
        "label": "货箱B2 8t",
        "mass": 8,
        "x": 5,
        "y": -1.2,
        "attached": null
      },
      {
        "id": "B3",
        "label": "货箱B3 10t",
        "mass": 10,
        "x": 7,
        "y": -1.2,
        "attached": null
      },
      {
        "id": "B4",
        "label": "货箱B4 6t",
        "mass": 6,
        "x": 9,
        "y": -1.2,
        "attached": null
      }
    ]
  },
  {
    "id": "stern_pair",
    "name": "船尾两侧等重对置",
    "description": "两组等重货分别固定在船尾的左后绑扎点 P2 与右后绑扎点 S2，用于核实横倾抵消而纵倾保留。",
    "expected": {
      "heel": "两箱横向力矩 10×(-3)+10×(+3)=0，横倾角为 0（抵消）。",
      "trim": "纵向力矩 20×8=160 t·m（另加空船体项），纵倾角不为 0（保留）。"
    },
    "boxes": [
      {
        "id": "L1",
        "label": "左舷尾货 10t",
        "mass": 10,
        "x": 8,
        "y": -3,
        "attached": "P2"
      },
      {
        "id": "R1",
        "label": "右舷尾货 10t",
        "mass": 10,
        "x": 8,
        "y": 3,
        "attached": "S2"
      }
    ]
  },
  {
    "id": "unequal_arm",
    "name": "等质量不等距·手算符号",
    "description": "左右两箱质量都是 8t，但距船心横向距离不同：左舷箱距 3m，右舷箱距 1m。用于手算横向力矩符号。",
    "handCalc": {
      "steps": [
        "左舷箱：m·y = 8 × (-3) = -24 t·m",
        "右舷箱：m·y = 8 × (+1) = +8 t·m",
        "合计 My = -24 + 8 = -16 t·m < 0"
      ],
      "conclusion": "横向力矩为负，船向左舷（port）一侧横倾。符号规则：y 向右舷为正，My<0 即左舷更重。"
    },
    "boxes": [
      {
        "id": "UL",
        "label": "左舷远箱 8t",
        "mass": 8,
        "x": 4,
        "y": -3,
        "attached": null
      },
      {
        "id": "UR",
        "label": "右舷近箱 8t",
        "mass": 8,
        "x": 4,
        "y": 1,
        "attached": null
      }
    ]
  }
];
