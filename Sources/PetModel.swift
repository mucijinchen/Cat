// Display labels for the bundled CatColours registry. Never interpolate a saved
// key into JavaScript unless it belongs to this registry.
struct PetModel {
    let title: String
    let scale: Double
    let variants: [(id: String, title: String)]
    var id: String { variants[0].id == "black" ? "cat" : variants[0].id }
    static let all: [PetModel] = [
        PetModel(title:"短毛猫",scale:1,variants:[("black","黑色"),("orange","橘色"),("cat-grey","灰色"),("cat-white","白色"),("cat-cream","奶油"),("cat-brown","棕色")]),
        PetModel(title:"缅因猫",scale:1.1,variants:[("mainecoon","棕虎斑"),("mainecoon-silver","银虎斑"),("mainecoon-red","红色"),("mainecoon-smoke","烟黑"),("mainecoon-blue","蓝色"),("mainecoon-white","白色")]),
        PetModel(title:"暹罗猫",scale:1,variants:[("siamese","海豹重点"),("siamese-blue","蓝重点"),("siamese-chocolate","巧克力重点"),("siamese-lilac","淡紫重点"),("siamese-red","红重点")]),
        PetModel(title:"小狗",scale:1,variants:[("dog","棕色"),("dog-golden","金色"),("dog-black","黑棕"),("dog-white","白色"),("dog-grey","灰色"),("dog-red","红色")]),
        PetModel(title:"巴哥犬",scale:0.95,variants:[("pug","浅黄"),("pug-black","黑色"),("pug-apricot","杏色"),("pug-silver","银色"),("pug-chocolate","巧克力")]),
        PetModel(title:"腊肠犬",scale:1,variants:[("dachshund","黑棕"),("dachshund-red","红色"),("dachshund-chocolate","巧克力棕"),("dachshund-cream","奶油"),("dachshund-grey","蓝棕")]),
        PetModel(title:"跳蛛",scale:1.2,variants:[("jumping","黑白"),("jumping-orange","帝王橘"),("jumping-grey","灰色"),("jumping-red","红背"),("jumping-peacock","孔雀蓝"),("jumping-green","玉兰绿")]),
        PetModel(title:"捕鸟蛛",scale:1.2,variants:[("tarantula","红膝"),("tarantula-blue","钴蓝"),("tarantula-gold","金膝"),("tarantula-pink","粉趾"),("tarantula-green","绿岛"),("tarantula-rose","玫瑰")]),
        PetModel(title:"寡妇蛛",scale:1.2,variants:[("widow","黑色"),("widow-red","红色"),("widow-brown","棕色"),("widow-white","白色"),("widow-plum","梅紫")]),
        PetModel(title:"仓鼠",scale:0.94,variants:[("hamster","金色"),("hamster-grey","灰色"),("hamster-white","白色"),("hamster-brown","棕色"),("hamster-black","黑色")]),
        PetModel(title:"小鼠",scale:1,variants:[("mouse","灰色"),("mouse-white","白色"),("mouse-brown","棕色"),("mouse-black","黑色"),("mouse-champagne","香槟"),("mouse-fawn","浅黄")]),
        PetModel(title:"兔子",scale:1,variants:[("rabbit","灰色"),("rabbit-white","白色"),("rabbit-brown","棕色"),("rabbit-black","黑色"),("rabbit-cream","奶油")]),
    ]
}
extension CatConfig {
    var choice: String {
        if let variant, PetModel.all.contains(where:{ $0.variants.contains(where:{$0.id == variant}) }) { return variant }
        return black ? "black" : "orange"
    }
    var pet: PetModel {
        let key = choice
        return PetModel.all.first { $0.variants.contains { $0.id == key } } ?? PetModel.all[0]
    }
    var petTitle: String {
        switch choice {
        case "black": return "黑猫"
        case "orange": return "橘猫"
        default: return pet.title
        }
    }
    func choice(for animal: PetModel) -> String {
        if pet.id == animal.id { return choice }
        if let key = last[animal.id], animal.variants.contains(where: { $0.id == key }) { return key }
        return animal.variants[0].id
    }
    mutating func select(_ id: String) {
        guard let target = PetModel.all.first(where: { $0.variants.contains { $0.id == id } }) else { return }
        let current = pet.id
        last[current] = choice
        last[target.id] = id
        black = id == "black"
        variant = ["black","orange"].contains(id) ? nil : id
    }
    mutating func swapCat() { select(choice == "black" ? "orange" : "black") }
}
