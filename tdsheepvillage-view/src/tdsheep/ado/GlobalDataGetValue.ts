import { GlobalData } from "./GlobalData";

export class GlobalDataGetValue {
  static INTER_CONFIG_SPLIT_CHAR = "^";

  static getLanguageStr(_id: number | string, ...args: (string | number)[]): string {
    let _find: string;
    let _subStr: string;
    let _str: string | null = null;
    if (GlobalData.$_global_language_str != null) {
      if (GlobalData.$_global_language_str.getElementsByTagName("id" + _id)[0] != undefined) {
        if (GlobalData.$_global_language_str.getElementsByTagName("id" + _id)[0].getAttribute("str") == "CHILD2010") {
          _str = (GlobalData.$_global_language_str.getElementsByTagName("id" + _id)[0] as any).children().toString(); //TOFIX
        } else {
          _str = GlobalData.$_global_language_str.getElementsByTagName("id" + _id)[0].getAttribute("str");
        }
      } else {
        _str = null;
      }
    }
    if (!_str?.length) {
      return "";
    }
    let _index = _str.search("%%");
    while (_index != -1) {
      _subStr = _str.slice(_index, _index + 6);
      _str = _str.replace(_subStr, GlobalDataGetValue.getLanguageStr(parseInt(_subStr.slice(2))));
      _index = _str.search("%%");
    }
    for (let i = 0; i < args.length; i++) {
      _find = "%" + i;
      _str = _str?.replaceAll(_find, String(args[i]));
    }
    return _str;
  }

  static getDataProfileTxt(_id: string | null): string {
    if (!_id) {
      return "";
    }
    const _oldStr = String(_id);
    if (_oldStr.indexOf(GlobalDataGetValue.INTER_CONFIG_SPLIT_CHAR) == -1) {
      return _oldStr;
    }
    const _arr = _oldStr.split(GlobalDataGetValue.INTER_CONFIG_SPLIT_CHAR);
    const _xmlId = _arr[0];
    const _cnStr = _arr[1];
    const _doc = GlobalData.$_global_dataProfile_txt;
    if (_doc == null) {
      return _cnStr;
    }
    const _node = _doc.getElementsByTagName(_xmlId)[0];
    if (_node == undefined) {
      return _cnStr;
    }
    return (_node.getAttribute("s") ?? "").replace(/\\n/g, "\n");
  }
}
