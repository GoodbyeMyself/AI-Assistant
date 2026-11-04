/** RailSubmenu模块，负责 src/layout 下的实现。 */

import { useState } from "react";
import { Menu, Popover } from "antd";
import { useLocation, useNavigate } from "react-router-dom";
import type { SidebarItem } from "../config/navigation.js";
import "./rail-submenu.css";

/** Sidebar groups share the same flyout behavior and selected-page treatment. */
export function RailSubmenu({ item }: { item: SidebarItem }) {
    const [open, setOpen] = useState(false);
    const { pathname } = useLocation();
    const navigate = useNavigate();
    const selected = item.children?.find(
        (child) => pathname === child.path || pathname.startsWith(child.path + "/"),
    );
    const active = pathname === item.path || selected !== undefined;
    return (
        <Popover
            placement="rightTop"
            // The focus trigger closes on the rail button's blur, before a popup item
            // receives its click. Open on focus explicitly without blur-to-close.
            trigger={["hover", "click"]}
            mouseEnterDelay={0.15}
            mouseLeaveDelay={0.3}
            arrow={false}
            open={open}
            onOpenChange={setOpen}
            classNames={{ root: "rail-submenu-popover" }}
            content={
                <div
                    className="rail-submenu-panel"
                    onKeyDown={(event) => {
                        if (event.key === "Escape") setOpen(false);
                    }}
                >
                    <div className="rail-submenu-title">{item.name}</div>
                    <Menu
                        className="rail-submenu-menu"
                        selectedKeys={selected ? [selected.path] : []}
                        onClick={({ key }) => {
                            void navigate(key);
                            setOpen(false);
                        }}
                        items={(item.children ?? []).map((child) => ({
                            key: child.path,
                            icon: <span aria-hidden="true">{child.icon}</span>,
                            label: child.name,
                        }))}
                    />
                </div>
            }
        >
            <button
                type="button"
                className={`assistant-desktop-rail-link rail-submenu-trigger${active ? " is-active" : ""}`}
                aria-label={item.name}
                aria-haspopup="menu"
                aria-expanded={open}
                onFocus={() => setOpen(true)}
                onClick={() => setOpen(true)}
                onKeyDown={(event) => {
                    if (event.key === "Escape") setOpen(false);
                }}
            >
                <span aria-hidden="true">{item.icon}</span>
            </button>
        </Popover>
    );
}
