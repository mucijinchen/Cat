#pragma once
// The caller supplies the current executable's complete quoted command.
// Do not touch unrelated Run values (including older portable copies).
enum class LoginEntry { Missing, Ours, AnotherCat, Foreign, Error };
enum class LoginState { Off, On, OtherFolder, Conflict, Failed };
constexpr wchar_t loginName[]=L"mucijinchen.Cat";
constexpr wchar_t legacyLoginName[]=L"Cat";

template<class Registry>
LoginState startup(Registry& registry,int set=-1){
 const auto current=registry.read(loginName),legacy=registry.read(legacyLoginName);
 using Entry=LoginEntry;
 if(current==Entry::Error||legacy==Entry::Error)return LoginState::Failed;
 if(set==0){
  if(current==Entry::Ours&&!registry.removeOwned(loginName))return LoginState::Failed;
  if(legacy==Entry::Ours&&!registry.removeOwned(legacyLoginName))return LoginState::Failed;
  return startup(registry);
 }
 if(current==Entry::Ours||legacy==Entry::Ours)return LoginState::On;
 if(current==Entry::AnotherCat||legacy==Entry::AnotherCat)return LoginState::OtherFolder;
 if(current!=Entry::Missing)return LoginState::Conflict;
 if(set!=1)return LoginState::Off;
 return registry.create()&&registry.read(loginName)==Entry::Ours?LoginState::On:LoginState::Failed;
}
